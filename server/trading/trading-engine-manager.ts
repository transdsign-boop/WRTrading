import { WebSocket } from "ws";
import { AsterClient } from "../aster-client";
import { TradingEngine } from "./trading-engine";
import { storage } from "../storage";
import { errorLogger } from "../error-logger";
import { healthMonitor } from "../health-monitor";
import { bybitMirrorManager } from "./bybit-mirror-manager";
import type { LiquidationEvent } from "@shared/schema";

interface EngineInstance {
  credentialId: string;
  credentialName: string;
  asterClient: AsterClient;
  tradingEngine: TradingEngine;
  liquidationWs: WebSocket | null;
  isRunning: boolean;
}

/**
 * Manages multiple trading engine instances, one per API credential
 * Allows running multiple trading strategies simultaneously on different accounts
 */
export class TradingEngineManager {
  private engines: Map<string, EngineInstance> = new Map();
  private connectedClients: Set<WebSocket> = new Set();
  private sharedLiquidationWs: WebSocket | null = null;
  private globalReconciliationInterval: NodeJS.Timeout | null = null;
  private readonly RECONCILIATION_INTERVAL_MS = 60000; // 1 minute

  /**
   * Initialize all engines from stored credentials
   */
  async initializeAll(): Promise<void> {
    console.log("🔧 Initializing Trading Engine Manager...");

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

      // Create a SINGLE shared liquidation WebSocket for ALL engines
      if (this.engines.size > 0) {
        this.initializeSharedLiquidationStream();
        this.startGlobalReconciliation();
        this.startHealthMonitoring();
      }
    } catch (error: any) {
      console.error("Failed to initialize Trading Engine Manager:", error);
      errorLogger.logError("ENGINE_MANAGER", "Failed to initialize engine manager", error.message);
    }
  }

  /**
   * Initialize the shared liquidation WebSocket that broadcasts to all engines
   */
  private initializeSharedLiquidationStream(): void {
    // Get any engine's asterClient to create the WebSocket (they all connect to the same public stream)
    const firstEngine = Array.from(this.engines.values())[0];
    if (!firstEngine) return;

    console.log("🔗 Creating shared liquidation stream for all credentials...");

    this.sharedLiquidationWs = firstEngine.asterClient.createLiquidationStream(
      async (liquidation) => {
        try {
          // Store liquidation ONCE before broadcasting to all engines
          const storedEvent = await this.storeLiquidation(liquidation);

          if (!storedEvent) {
            console.log(`⚠️  Liquidation not stored (duplicate?): ${liquidation.symbol}`);
            return;
          }

          // CRITICAL: Route to ALL engines - don't use await to prevent blocking
          const runningEngines = Array.from(this.engines.entries()).filter(([_, i]) => i.isRunning);
          console.log(`📡 Routing ${storedEvent.pair} to ${runningEngines.length} running engines`);

          for (const [credentialId, instance] of runningEngines) {
            // Fire and forget - don't await to prevent one engine blocking others
            instance.tradingEngine.processLiquidation(storedEvent).catch(err => {
              console.error(`Error processing ${storedEvent.pair} in ${instance.credentialName}:`, err);
            });
          }

          // INDEPENDENT BYBIT TRADING: Send signal to Bybit mirror for independent evaluation
          // This allows Bybit accounts to trade even when Aster doesn't (max positions, etc.)
          if (runningEngines.length > 0) {
            const firstCredentialId = runningEngines[0][0];
            bybitMirrorManager.processLiquidationSignal(storedEvent, firstCredentialId).catch(err => {
              console.error('Bybit independent signal processing error:', err.message);
            });
          }

          // Broadcast to connected WebSocket clients with calculated percentile
          await this.broadcastLiquidationToClients(liquidation, storedEvent);
        } catch (error) {
          console.error('Error in liquidation callback:', error);
        }
      },
      (error) => {
        console.error("Shared liquidation stream error:", error);
        errorLogger.logError(
          "LIQUIDATION_STREAM",
          "Shared liquidation stream error",
          error
        );
      },
      () => {
        // onReconnect callback
        console.log("🔄 Liquidation stream reconnected - resuming trading");
      }
    );

    console.log("✅ Shared liquidation stream created - broadcasting to all credentials");
  }

  /**
   * Initialize a single engine for a credential
   */
  async initializeEngine(credentialId: string): Promise<void> {
    // Check if already initialized
    if (this.engines.has(credentialId)) {
      console.log(`Engine for credential ${credentialId} already initialized`);
      return;
    }

    const credential = await storage.getApiCredential(credentialId);
    if (!credential) {
      throw new Error(`Credential ${credentialId} not found`);
    }

    console.log(`🚀 Initializing engine for credential: ${credential.name}`);

    // Create Aster client
    const asterClient = new AsterClient({
      apiKey: credential.apiKey,
      apiSecret: credential.apiSecret,
    });

    // Create trading engine instance
    const tradingEngine = new TradingEngine();
    await tradingEngine.initialize(asterClient, credentialId);

    // Store engine instance (no individual liquidation WebSocket)
    const instance: EngineInstance = {
      credentialId,
      credentialName: credential.name,
      asterClient,
      tradingEngine,
      liquidationWs: null, // No longer used - we use shared WebSocket
      isRunning: false,
    };

    this.engines.set(credentialId, instance);

    // Auto-start if credential is active and trading is enabled
    const config = await storage.getTradingConfig(credentialId);
    if (credential.isActive && config?.enabled) {
      await this.startEngine(credentialId);
    }

    console.log(`✅ Engine initialized for ${credential.name}`);
  }

  /**
   * Handle incoming liquidation event
   */
  /**
   * Store liquidation to database once (called before broadcasting to engines)
   */
  private async storeLiquidation(liquidation: any): Promise<any | null> {
    // Validate liquidation data before processing
    if (!liquidation?.symbol || !liquidation?.side || !liquidation?.originalQuantity || !liquidation?.price || !liquidation?.orderTradeTime) {
      console.error(`Invalid liquidation data received:`, JSON.stringify(liquidation));
      return null;
    }

    // Validate timestamp is a valid number and creates a valid Date
    const timestamp = Number(liquidation.orderTradeTime);
    if (isNaN(timestamp) || timestamp <= 0) {
      console.error(`Invalid timestamp in liquidation: ${liquidation.orderTradeTime}`);
      return null;
    }

    // Validate that the timestamp creates a valid Date object
    const dateObj = new Date(timestamp);
    if (isNaN(dateObj.getTime())) {
      console.error(`Timestamp does not create valid Date: ${timestamp}`);
      return null;
    }

    try {
      // Store to database ONCE
      // =========================================================================
      // CRITICAL: DO NOT CHANGE THIS LOGIC WITHOUT EXPLICIT CONFIRMATION
      // =========================================================================
      // Convert BUY/SELL to long/short for consistency with imported data
      // - SELL liquidation = LONG positions got liquidated (they had to sell)
      // - BUY liquidation = SHORT positions got liquidated (they had to buy back)
      // This determines what we store in the database and affects signal generation
      // =========================================================================
      const normalizedSide = liquidation.side.toUpperCase() === 'SELL' ? 'long' : 'short';
      const storedEvent = await storage.createLiquidationEvent({
        pair: liquidation.symbol,
        side: normalizedSide,
        amount: liquidation.originalQuantity,
        price: liquidation.price,
        exchange: "aster",
        timestamp: dateObj,
      });

      // Check if insert succeeded (returns undefined on duplicate due to onConflictDoNothing)
      if (!storedEvent) {
        return null;
      }

      console.log(
        `📊 Liquidation stored: ${liquidation.symbol} ${normalizedSide} ${liquidation.originalQuantity} @ ${liquidation.price}`
      );

      return storedEvent;
    } catch (error: any) {
      console.error(`Error storing liquidation:`, error);
      errorLogger.logError(
        "LIQUIDATION_STORAGE",
        `Error storing liquidation`,
        error.message
      );
      return null;
    }
  }

  /**
   * Broadcast liquidation to connected WebSocket clients with calculated percentile
   */
  private async broadcastLiquidationToClients(liquidation: any, storedEvent: any): Promise<void> {
    try {
      const dateObj = new Date(liquidation.orderTradeTime);
      const sizeUsd = parseFloat(liquidation.originalQuantity) * parseFloat(liquidation.price);

      // Calculate percentile based on all liquidations for this specific asset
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
          if (values[i] < sizeUsd) {
            position = i + 1;
          } else {
            break;
          }
        }
        percentile = Math.max(1, Math.min(100, Math.round((position / values.length) * 100)));
      }

      // Check if this asset is tracked by any credential
      const allAssetConfigs = await storage.getAllAssetStrategyConfigs();
      const isTrackedAsset = allAssetConfigs.some(c => c.symbol === liquidation.symbol && c.enabled);

      // Check if this liquidation would be actionable (meets tier thresholds)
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
          side: storedEvent.side, // Use normalized side from stored event
          amount: liquidation.originalQuantity,
          price: liquidation.price,
          sizeUsd: sizeUsd.toFixed(2),
          percentile,
          isTrackedAsset,
          isActionable,
          timestamp: dateObj,
        },
      });

      console.log(`📡 Broadcasting ${liquidation.symbol} P${percentile} to ${this.connectedClients.size} clients (tracked: ${isTrackedAsset}, actionable: ${isActionable})`);
      this.connectedClients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(message);
        }
      });
    } catch (error: any) {
      console.error(`Error broadcasting liquidation:`, error);
    }
  }

  private async handleLiquidation(
    credentialId: string,
    credentialName: string,
    liquidation: any,
    storedEvent: any
  ): Promise<void> {
    try {
      // Process through the appropriate trading engine
      const instance = this.engines.get(credentialId);
      if (instance && instance.isRunning) {
        console.log(`📤 Routing ${storedEvent.pair} liquidation to ${credentialName} engine`);
        await instance.tradingEngine.processLiquidation(storedEvent);
      }

      // Broadcast to connected clients (only once from first engine to avoid duplicates)
      const firstCredentialId = Array.from(this.engines.keys())[0];
      if (credentialId === firstCredentialId) {
        const dateObj = new Date(liquidation.orderTradeTime);
        const sizeUsd = parseFloat(liquidation.originalQuantity) * parseFloat(liquidation.price);

        // Calculate percentile based on all liquidations for this specific asset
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
            if (values[i] < sizeUsd) {
              position = i + 1;
            } else {
              break;
            }
          }
          percentile = Math.max(1, Math.min(100, Math.round((position / values.length) * 100)));
        }

        const message = JSON.stringify({
          type: "liquidation",
          data: {
            credentialId,
            credentialName,
            pair: liquidation.symbol,
            side: liquidation.side.toLowerCase(),
            amount: liquidation.originalQuantity,
            price: liquidation.price,
            sizeUsd: sizeUsd.toFixed(2),
            percentile,
            timestamp: dateObj,
          },
        });

        console.log(`   Broadcasting to ${this.connectedClients.size} connected clients`);
        this.connectedClients.forEach((client) => {
          if (client.readyState === WebSocket.OPEN) {
            client.send(message);
          }
        });
      }
    } catch (error: any) {
      console.error(`[${credentialName}] Error processing liquidation:`, error);
      errorLogger.logError(
        "LIQUIDATION_PROCESSING",
        `Error processing liquidation for ${credentialName}`,
        error.message,
        undefined,
        undefined,
        credentialId
      );
    }
  }

  /**
   * Start a specific engine
   */
  async startEngine(credentialId: string): Promise<void> {
    let instance = this.engines.get(credentialId);

    // If engine doesn't exist, initialize it first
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

    // Enable trading in config
    await storage.upsertTradingConfig({ enabled: true }, credentialId);

    await instance.tradingEngine.start();
    instance.isRunning = true;
    console.log(`✅ [${instance.credentialName}] Trading engine started`);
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

    // Disable trading in config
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
    if (!instance) {
      return;
    }

    // Stop if running
    if (instance.isRunning) {
      await this.stopEngine(credentialId);
    }

    this.engines.delete(credentialId);
    console.log(`🗑️  [${instance.credentialName}] Engine removed`);

    // If this was the last engine, close the shared WebSocket
    if (this.engines.size === 0 && this.sharedLiquidationWs) {
      this.sharedLiquidationWs.close();
      this.sharedLiquidationWs = null;
      console.log("🔌 Closed shared liquidation stream");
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

  /**
   * Register a WebSocket client for broadcasts
   */
  addWebSocketClient(client: WebSocket): void {
    this.connectedClients.add(client);
  }

  /**
   * Unregister a WebSocket client
   */
  removeWebSocketClient(client: WebSocket): void {
    this.connectedClients.delete(client);
  }

  /**
   * Start health monitoring for WebSocket and engines
   */
  private startHealthMonitoring(): void {
    console.log("🏥 Starting health monitoring...");

    // Monitor WebSocket connection
    healthMonitor.register(
      "liquidation-websocket",
      async () => {
        if (!this.sharedLiquidationWs) return false;
        return this.sharedLiquidationWs.readyState === WebSocket.OPEN;
      },
      {
        interval: 30000, // Check every 30 seconds
        maxFailures: 2,
        onFailure: () => {
          console.error("❌ WebSocket health check failed - attempting to reconnect...");
          errorLogger.logError(
            "WEBSOCKET_HEALTH",
            "WebSocket connection lost",
            "Attempting to reinitialize connection"
          );
          // Reinitialize the WebSocket
          if (this.sharedLiquidationWs) {
            this.sharedLiquidationWs.terminate();
          }
          this.initializeSharedLiquidationStream();
        },
      }
    );

    // Monitor engine health
    healthMonitor.register(
      "trading-engines",
      async () => {
        const runningEngines = Array.from(this.engines.values()).filter(
          (e) => e.isRunning
        ).length;
        return runningEngines > 0;
      },
      {
        interval: 60000, // Check every minute
        maxFailures: 5,
        onFailure: () => {
          console.error("❌ No trading engines running");
          errorLogger.logError(
            "ENGINE_HEALTH",
            "No trading engines running",
            "All engines may have stopped"
          );
        },
      }
    );

    healthMonitor.start();
  }

  /**
   * Start global TP/SL reconciliation for all accounts
   * Runs every 1 minute to ensure all positions have correct TP/SL orders
   */
  private startGlobalReconciliation(): void {
    console.log(`🔍 Starting global TP/SL reconciliation (runs every ${this.RECONCILIATION_INTERVAL_MS / 1000}s)`);

    // Run immediately on startup
    this.reconcileAllAccounts();

    // Then run on interval
    this.globalReconciliationInterval = setInterval(() => {
      this.reconcileAllAccounts();
    }, this.RECONCILIATION_INTERVAL_MS);
  }

  /**
   * Reconcile TP/SL orders for ALL accounts
   * Checks every position across all credentials and ensures TP/SL orders are correctly placed
   */
  private async reconcileAllAccounts(): Promise<void> {
    try {
      console.log(`\n🔍 ===== GLOBAL TP/SL RECONCILIATION START =====`);
      console.log(`   Checking ${this.engines.size} account(s)...`);

      const promises = [];

      // Run reconciliation for all engines in parallel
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
      console.log(`✅ ===== GLOBAL TP/SL RECONCILIATION COMPLETE =====\n`);

    } catch (error: any) {
      console.error(`❌ Error in global reconciliation:`, error.message);
      errorLogger.logError("GLOBAL_RECONCILIATION", "Global reconciliation failed", error.message);
    }
  }

  /**
   * Stop all engines
   */
  async stopAll(): Promise<void> {
    console.log("🛑 Stopping all trading engines...");

    // Stop global reconciliation
    if (this.globalReconciliationInterval) {
      clearInterval(this.globalReconciliationInterval);
      this.globalReconciliationInterval = null;
      console.log("🔍 Stopped global TP/SL reconciliation");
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

    // Close the shared liquidation WebSocket
    if (this.sharedLiquidationWs) {
      this.sharedLiquidationWs.close();
      this.sharedLiquidationWs = null;
      console.log("🔌 Closed shared liquidation stream");
    }
  }
}

// Export singleton instance
export const tradingEngineManager = new TradingEngineManager();
