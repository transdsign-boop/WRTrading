import { WebSocket } from "ws";
import { AsterClient } from "../aster-client";
import { BybitClient } from "../bybit-client";
import { BybitLiquidationStream } from "../bybit-liquidation-stream";
import { TradingEngine } from "./trading-engine";
import { storage } from "../storage";
import { errorLogger } from "../error-logger";
import type { LiquidationEvent } from "@shared/schema";

interface EngineInstance {
  credentialId: string;
  credentialName: string;
  bybitClient: BybitClient;
  tradingEngine: TradingEngine;
  isRunning: boolean;
}

/**
 * Manages multiple trading engine instances, one per API credential
 * Trades on BYBIT using signals from BOTH Aster and Bybit liquidation streams
 */
export class TradingEngineManager {
  private engines: Map<string, EngineInstance> = new Map();
  private connectedClients: Set<WebSocket> = new Set();

  // Dual liquidation streams - both feed into the same signal pipeline
  private asterLiquidationWs: WebSocket | null = null;
  private bybitLiquidationStream: BybitLiquidationStream | null = null;

  private globalReconciliationInterval: NodeJS.Timeout | null = null;
  private readonly RECONCILIATION_INTERVAL_MS = 60000; // 1 minute

  /**
   * Initialize all engines from stored credentials
   */
  async initializeAll(): Promise<void> {
    console.log("🔧 Initializing Trading Engine Manager (Bybit)...");

    try {
      const credentials = await storage.getApiCredentials();

      if (credentials.length === 0) {
        console.log("No API credentials found - skipping engine initialization");
        return;
      }

      // Initialize an engine for each credential
      for (const credential of credentials) {
        try {
          await this.initializeEngine(credential.id);
        } catch (error: any) {
          console.error(`Failed to initialize engine for ${credential.name}:`, error.message);
          errorLogger.logError(
            "ENGINE_INIT",
            `Failed to initialize engine for credential ${credential.name}`,
            error.message,
            undefined,
            undefined,
            credential.id
          );
        }
      }

      console.log(`✅ Trading Engine Manager initialized with ${this.engines.size} engine(s)`);

      // Start liquidation streams and reconciliation
      if (this.engines.size > 0) {
        this.initializeAsterLiquidationStream();
        this.initializeBybitLiquidationStream();
        this.startGlobalReconciliation();
      }
    } catch (error: any) {
      console.error("Failed to initialize Trading Engine Manager:", error);
      errorLogger.logError("ENGINE_MANAGER", "Failed to initialize engine manager", error.message);
    }
  }

  /**
   * Initialize the Aster public liquidation stream (no auth needed)
   * This provides liquidation signals from Aster DEX
   */
  private initializeAsterLiquidationStream(): void {
    console.log("🔗 Creating Aster liquidation stream for signals...");

    try {
      // Create a minimal AsterClient just for the public liquidation stream
      // No valid API keys needed - liquidation stream is public
      const asterClient = new AsterClient({
        apiKey: "public-stream-only",
        apiSecret: "public-stream-only",
      });

      this.asterLiquidationWs = asterClient.createLiquidationStream(
        async (liquidation) => {
          try {
            const storedEvent = await this.storeLiquidation(liquidation, "aster");
            if (!storedEvent) return;

            // Route to all running engines
            this.routeToEngines(storedEvent);

            // Broadcast to connected WebSocket clients
            await this.broadcastLiquidationToClients(liquidation, storedEvent);
          } catch (error) {
            console.error('Error in Aster liquidation callback:', error);
          }
        },
        (error) => {
          console.error("Aster liquidation stream error:", error);
          errorLogger.logError("LIQUIDATION_STREAM", "Aster liquidation stream error", error);
        },
        () => {
          console.log("🔄 Aster liquidation stream reconnected");
        }
      );

      console.log("✅ Aster liquidation stream created");
    } catch (error: any) {
      console.error("Failed to create Aster liquidation stream:", error.message);
      errorLogger.logError("LIQUIDATION_STREAM", "Failed to create Aster liquidation stream", error.message);
    }
  }

  /**
   * Initialize the Bybit liquidation stream
   * This provides liquidation signals from Bybit
   */
  private async initializeBybitLiquidationStream(): Promise<void> {
    console.log("🔗 Creating Bybit liquidation stream for signals...");

    try {
      this.bybitLiquidationStream = new BybitLiquidationStream();

      // Get configured symbols and start the stream
      const allConfigs = await storage.getAssetStrategyConfigs();
      const enabledSymbols = allConfigs
        .filter((c: any) => c.enabled)
        .map((c: any) => c.symbol);
      const uniqueSymbols = [...new Set(enabledSymbols)] as string[];

      if (uniqueSymbols.length > 0) {
        this.bybitLiquidationStream.start(
          uniqueSymbols,
          async (liquidation) => {
            try {
              const storedEvent = await this.storeBybitLiquidation(liquidation);
              if (!storedEvent) return;

              this.routeToEngines(storedEvent);
              await this.broadcastBybitLiquidationToClients(liquidation, storedEvent);
            } catch (error) {
              console.error('Error in Bybit liquidation callback:', error);
            }
          },
          (error: Error) => {
            console.error("Bybit liquidation stream error:", error);
            errorLogger.logError("LIQUIDATION_STREAM", "Bybit liquidation stream error", error.message);
          }
        );
        console.log(`📡 Subscribed to Bybit liquidation feed for ${uniqueSymbols.length} symbols`);
      }

      console.log("✅ Bybit liquidation stream created");
    } catch (error: any) {
      console.error("Failed to create Bybit liquidation stream:", error.message);
      errorLogger.logError("LIQUIDATION_STREAM", "Failed to create Bybit liquidation stream", error.message);
    }
  }

  /**
   * Subscribe to additional Bybit liquidation symbols dynamically
   */
  async subscribeBybitLiquidationSymbols(symbols: string[]): Promise<void> {
    if (!this.bybitLiquidationStream) return;
    this.bybitLiquidationStream.subscribe(symbols);
  }

  /**
   * Route liquidation event to all running engines
   */
  private routeToEngines(storedEvent: LiquidationEvent): void {
    const runningEngines = Array.from(this.engines.entries()).filter(([_, i]) => i.isRunning);
    console.log(`📡 Routing ${storedEvent.pair} to ${runningEngines.length} running engines`);

    for (const [credentialId, instance] of runningEngines) {
      instance.tradingEngine.processLiquidation(storedEvent)
        .then(() => {
          // Broadcast compliance update after trade execution (delayed to allow settlement)
          setTimeout(() => this.broadcastComplianceUpdate(credentialId), 3000);
        })
        .catch(err => {
          console.error(`Error processing ${storedEvent.pair} in ${instance.credentialName}:`, err);
        });
    }
  }

  /**
   * Initialize a single engine for a credential
   */
  async initializeEngine(credentialId: string): Promise<void> {
    if (this.engines.has(credentialId)) {
      console.log(`Engine for credential ${credentialId} already initialized`);
      return;
    }

    const credential = await storage.getApiCredential(credentialId);
    if (!credential) {
      throw new Error(`Credential ${credentialId} not found`);
    }

    console.log(`🚀 Initializing engine for credential: ${credential.name}`);

    // Create Bybit client (NOT Aster - this app trades on Bybit)
    const bybitClient = new BybitClient({
      apiKey: credential.apiKey,
      apiSecret: credential.apiSecret,
      demo: (credential as any).demo ?? false,
      testnet: (credential as any).testnet ?? false,
    });

    // Create trading engine instance
    const tradingEngine = new TradingEngine();
    await tradingEngine.initialize(bybitClient, credentialId);

    const instance: EngineInstance = {
      credentialId,
      credentialName: credential.name,
      bybitClient,
      tradingEngine,
      isRunning: false,
    };

    this.engines.set(credentialId, instance);

    // Auto-start if credential is active and trading is enabled
    const config = await storage.getTradingConfig(credentialId);
    if (credential.isActive && config?.enabled) {
      await this.startEngine(credentialId);
    }

    console.log(`✅ Engine initialized for ${credential.name} (Bybit)`);
  }

  /**
   * Store Aster liquidation to database
   */
  private async storeLiquidation(liquidation: any, source: string): Promise<LiquidationEvent | null> {
    if (!liquidation?.symbol || !liquidation?.side || !liquidation?.originalQuantity || !liquidation?.price || !liquidation?.orderTradeTime) {
      console.error(`Invalid liquidation data received:`, JSON.stringify(liquidation));
      return null;
    }

    const timestamp = Number(liquidation.orderTradeTime);
    if (isNaN(timestamp) || timestamp <= 0) {
      return null;
    }

    const dateObj = new Date(timestamp);
    if (isNaN(dateObj.getTime())) {
      return null;
    }

    try {
      // Convert BUY/SELL to long/short for consistency
      // SELL liquidation = LONG positions got liquidated
      // BUY liquidation = SHORT positions got liquidated
      const normalizedSide = liquidation.side.toUpperCase() === 'SELL' ? 'long' : 'short';
      const storedEvent = await storage.createLiquidationEvent({
        pair: liquidation.symbol,
        side: normalizedSide,
        amount: liquidation.originalQuantity,
        price: liquidation.price,
        exchange: source,
        timestamp: dateObj,
      });

      if (!storedEvent) return null;

      console.log(
        `📊 [${source}] Liquidation stored: ${liquidation.symbol} ${normalizedSide} ${liquidation.originalQuantity} @ ${liquidation.price}`
      );

      return storedEvent;
    } catch (error: any) {
      console.error(`Error storing liquidation:`, error);
      return null;
    }
  }

  /**
   * Store Bybit liquidation to database
   */
  private async storeBybitLiquidation(liquidation: any): Promise<LiquidationEvent | null> {
    if (!liquidation?.symbol || !liquidation?.side || !liquidation?.size || !liquidation?.price) {
      return null;
    }

    try {
      // Bybit liquidation format: side is "Buy" or "Sell"
      // Buy liquidation = SHORT positions got liquidated
      // Sell liquidation = LONG positions got liquidated
      const normalizedSide = liquidation.side.toUpperCase() === 'SELL' ? 'long' : 'short';
      const dateObj = new Date(liquidation.time || Date.now());

      const storedEvent = await storage.createLiquidationEvent({
        pair: liquidation.symbol,
        side: normalizedSide,
        amount: liquidation.size.toString(),
        price: liquidation.price.toString(),
        exchange: "bybit",
        timestamp: dateObj,
      });

      if (!storedEvent) return null;

      console.log(
        `📊 [bybit] Liquidation stored: ${liquidation.symbol} ${normalizedSide} ${liquidation.size} @ ${liquidation.price}`
      );

      return storedEvent;
    } catch (error: any) {
      console.error(`Error storing Bybit liquidation:`, error);
      return null;
    }
  }

  /**
   * Broadcast Aster liquidation to connected WebSocket clients
   */
  private async broadcastLiquidationToClients(liquidation: any, storedEvent: LiquidationEvent): Promise<void> {
    try {
      const dateObj = new Date(liquidation.orderTradeTime);
      const sizeUsd = parseFloat(liquidation.originalQuantity) * parseFloat(liquidation.price);

      const allLiquidations = await storage.getLiquidationEvents();
      const assetLiquidations = allLiquidations.filter(l => l.pair === liquidation.symbol);
      const values = assetLiquidations
        .map(l => parseFloat(l.amount) * parseFloat(l.price))
        .filter(v => !isNaN(v) && v > 0)
        .sort((a, b) => a - b);

      let percentile = 50;
      if (values.length > 0) {
        let position = 0;
        for (let i = 0; i < values.length; i++) {
          if (values[i] < sizeUsd) position = i + 1;
          else break;
        }
        percentile = Math.max(1, Math.min(100, Math.round((position / values.length) * 100)));
      }

      const allAssetConfigs = await storage.getAssetStrategyConfigs();
      const isTrackedAsset = allAssetConfigs.some((c: any) => c.symbol === liquidation.symbol && c.enabled);

      let isActionable = false;
      if (isTrackedAsset) {
        const assetConfig = allAssetConfigs.find(c => c.symbol === liquidation.symbol && c.enabled);
        if (assetConfig) {
          const tier1Percentile = assetConfig.tier1Percentile ?? 20;
          isActionable = percentile >= tier1Percentile;
        }
      }

      const message = JSON.stringify({
        type: "liquidation",
        data: {
          pair: liquidation.symbol,
          side: storedEvent.side,
          amount: liquidation.originalQuantity,
          price: liquidation.price,
          sizeUsd: sizeUsd.toFixed(2),
          percentile,
          isTrackedAsset,
          isActionable,
          source: "aster",
          timestamp: dateObj,
        },
      });

      this.connectedClients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(message);
        }
      });
    } catch (error: any) {
      console.error(`Error broadcasting liquidation:`, error);
    }
  }

  /**
   * Broadcast Bybit liquidation to connected WebSocket clients
   */
  private async broadcastBybitLiquidationToClients(liquidation: any, storedEvent: LiquidationEvent): Promise<void> {
    try {
      const sizeUsd = parseFloat(liquidation.size) * parseFloat(liquidation.price);

      const message = JSON.stringify({
        type: "liquidation",
        data: {
          pair: liquidation.symbol,
          side: storedEvent.side,
          amount: liquidation.size.toString(),
          price: liquidation.price.toString(),
          sizeUsd: sizeUsd.toFixed(2),
          percentile: 50, // Will be calculated properly if needed
          isTrackedAsset: true,
          isActionable: false,
          source: "bybit",
          timestamp: new Date(liquidation.time || Date.now()),
        },
      });

      this.connectedClients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(message);
        }
      });
    } catch (error: any) {
      console.error(`Error broadcasting Bybit liquidation:`, error);
    }
  }

  /**
   * Start a specific engine
   */
  async startEngine(credentialId: string): Promise<void> {
    let instance = this.engines.get(credentialId);

    if (!instance) {
      console.log(`Engine for ${credentialId} not found, initializing...`);
      await this.initializeEngine(credentialId);
      instance = this.engines.get(credentialId);

      if (!instance) {
        throw new Error(`Failed to initialize engine for credential ${credentialId}`);
      }
    }

    if (instance.isRunning) {
      console.log(`[${instance.credentialName}] Engine already running`);
      return;
    }

    await storage.upsertTradingConfig({ enabled: true }, credentialId);

    await instance.tradingEngine.start();
    instance.isRunning = true;
    console.log(`✅ [${instance.credentialName}] Trading engine started (Bybit)`);
    errorLogger.logInfo(
      "ENGINE_START",
      `Trading engine started for ${instance.credentialName}`,
      undefined,
      undefined,
      undefined,
      credentialId
    );
  }

  /**
   * Stop a specific engine
   */
  async stopEngine(credentialId: string): Promise<void> {
    const instance = this.engines.get(credentialId);
    if (!instance) {
      throw new Error(`No engine found for credential ${credentialId}`);
    }

    if (!instance.isRunning) {
      console.log(`[${instance.credentialName}] Engine already stopped`);
      return;
    }

    await storage.upsertTradingConfig({ enabled: false }, credentialId);

    instance.tradingEngine.stop();
    instance.isRunning = false;
    console.log(`🛑 [${instance.credentialName}] Trading engine stopped`);
    errorLogger.logInfo(
      "ENGINE_STOP",
      `Trading engine stopped for ${instance.credentialName}`,
      undefined,
      undefined,
      undefined,
      credentialId
    );
  }

  /**
   * Get an engine instance
   */
  getEngine(credentialId: string): TradingEngine | null {
    const instance = this.engines.get(credentialId);
    return instance?.tradingEngine ?? null;
  }

  /**
   * Remove an engine instance
   */
  async removeEngine(credentialId: string): Promise<void> {
    const instance = this.engines.get(credentialId);
    if (!instance) return;

    if (instance.isRunning) {
      await this.stopEngine(credentialId);
    }

    this.engines.delete(credentialId);
    console.log(`🗑️  [${instance.credentialName}] Engine removed`);

    if (this.engines.size === 0) {
      if (this.asterLiquidationWs) {
        this.asterLiquidationWs.close();
        this.asterLiquidationWs = null;
      }
      if (this.bybitLiquidationStream) {
        this.bybitLiquidationStream.stop();
        this.bybitLiquidationStream = null;
      }
      console.log("🔌 Closed all liquidation streams");
    }
  }

  /**
   * Get status of all engines
   */
  async getStatus(): Promise<Array<{
    credentialId: string;
    credentialName: string;
    isRunning: boolean;
    tradingEnabled: boolean;
    engineStatus: any;
  }>> {
    const statuses = [];

    for (const [credentialId, instance] of this.engines) {
      const engineStatus = await instance.tradingEngine.getStatus();
      const config = await storage.getTradingConfig(credentialId);

      statuses.push({
        credentialId,
        credentialName: instance.credentialName,
        isRunning: instance.isRunning,
        tradingEnabled: config?.enabled ?? false,
        engineStatus,
      });
    }

    return statuses;
  }

  addWebSocketClient(client: WebSocket): void {
    this.connectedClients.add(client);
  }

  removeWebSocketClient(client: WebSocket): void {
    this.connectedClients.delete(client);
  }

  /**
   * Get all engine instances (for iterating over all accounts)
   */
  getAllEngines(): TradingEngine[] {
    return Array.from(this.engines.values()).map(i => i.tradingEngine);
  }

  /**
   * Broadcast compliance status update to all connected WebSocket clients
   * Called after position open/close/update events
   */
  async broadcastComplianceUpdate(credentialId: string): Promise<void> {
    try {
      const credential = await storage.getApiCredential(credentialId);
      if (!credential) return;

      const { HyroRiskGuard } = await import("./hyro-risk-guard");
      const client = new BybitClient({
        apiKey: credential.apiKey,
        apiSecret: credential.apiSecret,
        demo: (credential as any).demo ?? false,
        testnet: (credential as any).testnet ?? false,
      });
      const guard = new HyroRiskGuard(client, storage as any, credentialId);
      const status = await guard.checkDrawdownStatus();

      const message = JSON.stringify({
        type: "compliance_update",
        data: {
          credentialId,
          ...status,
        },
      });

      this.connectedClients.forEach((wsClient) => {
        if (wsClient.readyState === WebSocket.OPEN) {
          wsClient.send(message);
        }
      });
    } catch (error: any) {
      console.error("Error broadcasting compliance update:", error.message);
    }
  }

  private startGlobalReconciliation(): void {
    console.log(`🔍 Starting global TP/SL reconciliation (runs every ${this.RECONCILIATION_INTERVAL_MS / 1000}s)`);

    this.reconcileAllAccounts();

    this.globalReconciliationInterval = setInterval(() => {
      this.reconcileAllAccounts();
    }, this.RECONCILIATION_INTERVAL_MS);
  }

  private async reconcileAllAccounts(): Promise<void> {
    try {
      console.log(`\n🔍 ===== GLOBAL TP/SL RECONCILIATION START =====`);
      console.log(`   Checking ${this.engines.size} account(s)...`);

      const promises = [];

      for (const [credentialId, instance] of this.engines) {
        if (instance.isRunning && instance.tradingEngine) {
          const promise = instance.tradingEngine.reconcileTpSlOrders()
            .catch((error: any) => {
              console.error(`❌ Reconciliation failed for ${instance.credentialName}:`, error.message);
              errorLogger.logError(
                "GLOBAL_RECONCILIATION",
                `Failed to reconcile ${instance.credentialName}`,
                error.message,
                undefined,
                undefined,
                credentialId
              );
            });
          promises.push(promise);
        }
      }

      await Promise.all(promises);

      // Broadcast compliance updates for all running engines after reconciliation
      for (const [credentialId, instance] of this.engines) {
        if (instance.isRunning) {
          this.broadcastComplianceUpdate(credentialId).catch(() => {});
        }
      }

      console.log(`✅ ===== GLOBAL TP/SL RECONCILIATION COMPLETE =====\n`);

    } catch (error: any) {
      console.error(`❌ Error in global reconciliation:`, error.message);
      errorLogger.logError("GLOBAL_RECONCILIATION", "Global reconciliation failed", error.message);
    }
  }

  async stopAll(): Promise<void> {
    console.log("🛑 Stopping all trading engines...");

    if (this.globalReconciliationInterval) {
      clearInterval(this.globalReconciliationInterval);
      this.globalReconciliationInterval = null;
    }

    for (const [credentialId, instance] of this.engines) {
      try {
        if (instance.isRunning) {
          await this.stopEngine(credentialId);
        }
      } catch (error: any) {
        console.error(`Error stopping engine for ${instance.credentialName}:`, error);
      }
    }

    if (this.asterLiquidationWs) {
      this.asterLiquidationWs.close();
      this.asterLiquidationWs = null;
    }

    if (this.bybitLiquidationStream) {
      this.bybitLiquidationStream.stop();
      this.bybitLiquidationStream = null;
    }

    console.log("✅ All engines and streams stopped");
  }
}

// Export singleton instance
export const tradingEngineManager = new TradingEngineManager();
