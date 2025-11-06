import type { LiquidationEvent } from "@shared/schema";
import { signalGenerator } from "./signal-generator";
import { riskManager } from "./risk-manager";
import { positionManager } from "./position-manager";
import { orderExecutor } from "./order-executor";
import { positionMonitor } from "./position-monitor";
import { storage } from "../storage";
import type { AsterClient } from "../aster-client";

export class TradingEngine {
  private isRunning = false;
  private asterClient: AsterClient | null = null;

  /**
   * Initialize trading engine with Aster client
   */
  async initialize(asterClient: AsterClient): Promise<void> {
    this.asterClient = asterClient;
    await orderExecutor.setAsterClient(asterClient);
    positionMonitor.setAsterClient(asterClient);
    console.log("🚀 Trading engine initialized");
  }

  /**
   * Start trading engine
   */
  async start(): Promise<void> {
    if (this.isRunning) {
      console.log("Trading engine already running");
      return;
    }

    // Check if trading is enabled
    const config = await storage.getTradingConfig();
    if (!config?.enabled) {
      console.log("❌ Trading is disabled in config");
      return;
    }

    this.isRunning = true;
    console.log("✅ Trading engine started");

    // Perform initial sync with exchange on startup to catch any positions closed while system was down
    console.log("🔄 Performing initial database-exchange sync...");
    try {
      await this.syncDatabaseWithExchange();
      console.log("✅ Initial sync completed");
    } catch (error: any) {
      console.error("⚠️  Initial sync failed:", error.message);
      // Continue anyway - position monitor will keep trying
    }

    // Start position monitor (will sync every 10 seconds)
    positionMonitor.start(10000); // Check every 10 seconds
  }

  /**
   * Stop trading engine
   */
  stop(): void {
    this.isRunning = false;
    positionMonitor.stop();
    console.log("🛑 Trading engine stopped");
  }

  /**
   * Sync database positions with exchange
   * Closes any positions in DB that no longer exist on exchange
   */
  async syncDatabaseWithExchange(): Promise<void> {
    if (!this.asterClient) {
      console.error("❌ Cannot sync: Aster client not initialized");
      return;
    }

    try {
      // Get all positions from exchange
      const exchangePositions = await this.asterClient.getPositions();

      // Get our open positions from database
      const dbPositions = await storage.getOpenPositions();

      if (dbPositions.length === 0) {
        console.log("   No open positions in database to sync");
        return;
      }

      // Create a map of exchange positions by symbol+side (for hedge mode support)
      const exchangePositionMap = new Map<string, number>();

      for (const p of exchangePositions) {
        const size = parseFloat(p.positionAmt);
        if (Math.abs(size) > 0.0001) {
          const side = size > 0 ? "LONG" : "SHORT";
          const key = `${p.symbol}-${side}`;
          exchangePositionMap.set(key, Math.abs(size));
        }
      }

      let syncedCount = 0;
      let orphanedCount = 0;

      // Check each database position against exchange
      for (const dbPos of dbPositions) {
        const positionKey = `${dbPos.symbol}-${dbPos.side}`;
        const exchangeSize = exchangePositionMap.get(positionKey);

        // Position no longer exists on exchange (closed manually or by TP/SL)
        if (!exchangeSize || exchangeSize < 0.0001) {
          orphanedCount++;
          console.log(`   ❌ Found orphaned: ${dbPos.symbol} ${dbPos.side}`);

          // Get final P&L from position
          const currentPrice = await orderExecutor.getCurrentPrice(dbPos.symbol);
          if (currentPrice) {
            const pnlData = positionManager.calculatePnL(dbPos, currentPrice);

            // Mark as closed with MANUAL reason (we don't know if it was TP/SL)
            await positionManager.closePosition(
              dbPos.id,
              "MANUAL",
              pnlData.unrealizedPnl
            );

            // Record closing trade for history
            const closeSide = dbPos.side === "LONG" ? "SELL" : "BUY";
            const positionSize = parseFloat(dbPos.currentSize);
            const totalValue = positionSize * currentPrice;

            await storage.createTrade({
              positionId: dbPos.id,
              tradeType: "MANUAL",
              side: closeSide,
              symbol: dbPos.symbol,
              price: currentPrice.toString(),
              size: positionSize.toString(),
              costUsd: totalValue.toString(),
              leverage: null,
              asterOrderId: null,
              status: "executed" as const,
            });

            console.log(`   ✅ Closed in DB - P&L: $${pnlData.unrealizedPnl.toFixed(2)}`);
            syncedCount++;
          }
        }
      }

      if (orphanedCount > 0) {
        console.log(`   🔄 Synced ${syncedCount}/${orphanedCount} orphaned positions`);
      } else {
        console.log(`   ✅ All ${dbPositions.length} positions in sync with exchange`);
      }
    } catch (error: any) {
      console.error("Error syncing with exchange:", error.message);
      throw error;
    }
  }

  /**
   * Process liquidation event - main entry point
   */
  async processLiquidation(liquidation: LiquidationEvent): Promise<void> {
    if (!this.isRunning) {
      return;
    }

    try {
      const symbol = liquidation.pair;

      // 1. Get strategy config for this asset
      const strategyConfig = await storage.getAssetStrategyConfig(symbol);

      if (!strategyConfig) {
        // No strategy configured for this asset, skip
        return;
      }

      if (!strategyConfig.enabled) {
        // Asset not enabled for trading
        return;
      }

      // 2. Get available balance from account
      if (!this.asterClient) {
        console.error("❌ Aster client not initialized");
        return;
      }

      const accountInfo = await this.asterClient.getAccountInfo();
      const availableBalance = parseFloat(accountInfo.availableBalance);

      if (availableBalance <= 0) {
        console.log(`❌ No available balance for trading`);
        return;
      }

      // 3. Generate trading signal with available balance
      const signal = await signalGenerator.generateSignal(
        liquidation,
        strategyConfig,
        availableBalance
      );

      if (!signal) {
        console.log(`⏭️  No signal generated for ${symbol}`);
        return;
      }

      console.log(
        `📊 Signal generated: ${signal.side} ${signal.symbol} @ $${signal.entryPrice} (size: $${signal.size}, percentile: ${signal.percentile})`
      );

      // 3. Check hedge mode and find existing position
      const tradingConfig = await storage.getTradingConfig();
      const hedgeModeEnabled = tradingConfig?.hedgeModeEnabled ?? false;

      let existingPosition;
      if (hedgeModeEnabled) {
        // Hedge mode: Look for position with matching symbol AND side
        existingPosition = await storage.getPositionBySymbolStatusAndSide(
          symbol,
          "OPEN",
          signal.side
        );
      } else {
        // Normal mode: Look for any position with matching symbol
        existingPosition = await storage.getPositionBySymbolAndStatus(
          symbol,
          "OPEN"
        );

        // If found and direction conflicts, skip the signal
        if (existingPosition && existingPosition.side !== signal.side) {
          console.log(
            `⏭️  Skipping ${signal.side} signal for ${symbol} - conflicts with existing ${existingPosition.side} position (hedge mode disabled)`
          );
          return;
        }
      }

      // 4. Run risk checks
      const riskCheck = await riskManager.checkSignal(signal);

      if (!riskCheck.allowed) {
        console.log(`❌ Risk check failed for ${symbol}: ${riskCheck.reason}`);
        return;
      }

      console.log(`✅ Risk check passed for ${symbol}`);

      // 5. Execute trade
      if (existingPosition) {
        // DCA into existing position (same direction)
        await this.executeDca(existingPosition, signal, availableBalance);
      } else {
        // Open new position
        await this.executeNewPosition(signal);
      }

      // 6. Record trade for cooldown
      riskManager.recordTrade(symbol);
    } catch (error: any) {
      console.error("Error processing liquidation:", error);
    }
  }

  /**
   * Execute new position
   */
  private async executeNewPosition(signal: any): Promise<void> {
    try {
      console.log(`🆕 Opening new position: ${signal.side} ${signal.symbol}`);

      // Execute order
      const orderResult = await orderExecutor.executeSignal(signal);

      if (!orderResult.success) {
        console.error(`Failed to execute order: ${orderResult.error}`);
        return;
      }

      // Create position record
      const position = await positionManager.createPosition(
        signal,
        orderResult.orderId,
        orderResult.takeProfitOrderId,
        orderResult.stopLossOrderId
      );

      console.log(
        `✅ Position opened: ${position.id} - ${signal.symbol} ${signal.side} @ $${orderResult.executedPrice}`
      );
    } catch (error: any) {
      console.error("Error executing new position:", error);
    }
  }

  /**
   * Execute DCA into existing position
   */
  private async executeDca(existingPosition: any, signal: any, availableBalance: number): Promise<void> {
    try {
      // Calculate DCA size
      const dcaSize = await signalGenerator.calculateDcaSize(
        existingPosition,
        signal.liquidationSizeUsd,
        signal.percentile,
        availableBalance,
        signal.strategyConfig
      );

      if (dcaSize <= 0) {
        console.log(
          `⏭️  No DCA: position at max size for ${signal.symbol}`
        );
        return;
      }

      // Check if DCA is allowed
      const dcaCheck = await riskManager.canDca(
        existingPosition,
        dcaSize,
        signal.strategyConfig
      );

      if (!dcaCheck.allowed) {
        console.log(`❌ DCA blocked: ${dcaCheck.reason}`);
        return;
      }

      // Validate DCA price - ensure we're averaging in at better prices
      const currentEntryPrice = parseFloat(existingPosition.entryPrice);
      const newEntryPrice = signal.entryPrice;

      if (existingPosition.side === "LONG") {
        // For LONG positions, only DCA if new price is LOWER than current entry
        if (newEntryPrice >= currentEntryPrice) {
          console.log(
            `⏭️  DCA blocked: price not improved for LONG (current: $${currentEntryPrice}, new: $${newEntryPrice})`
          );
          return;
        }
      } else if (existingPosition.side === "SHORT") {
        // For SHORT positions, only DCA if new price is HIGHER than current entry
        if (newEntryPrice <= currentEntryPrice) {
          console.log(
            `⏭️  DCA blocked: price not improved for SHORT (current: $${currentEntryPrice}, new: $${newEntryPrice})`
          );
          return;
        }
      }

      console.log(
        `📈 DCA into existing position: ${signal.symbol} +$${dcaSize.toFixed(2)}`
      );

      // Update signal with DCA size
      const dcaSignal = { ...signal, size: dcaSize };

      // Execute DCA order
      const orderResult = await orderExecutor.executeSignal(
        dcaSignal,
        existingPosition.id
      );

      if (!orderResult.success) {
        console.error(`Failed to execute DCA: ${orderResult.error}`);
        return;
      }

      // Update position with new size and entry
      await positionManager.addToPosition(
        existingPosition.id,
        dcaSize,
        orderResult.executedPrice ?? signal.entryPrice
      );

      console.log(
        `✅ DCA executed: ${signal.symbol} @ $${orderResult.executedPrice}`
      );
    } catch (error: any) {
      console.error("Error executing DCA:", error);
    }
  }

  /**
   * Get trading engine status
   */
  async getStatus(): Promise<{
    isRunning: boolean;
    tradingEnabled: boolean;
    openPositions: number;
    totalCapitalDeployed: number;
    positionMonitorStatus: any;
  }> {
    const config = await storage.getTradingConfig();
    const stats = await positionManager.getPositionStats();

    return {
      isRunning: this.isRunning,
      tradingEnabled: config?.enabled ?? false,
      openPositions: stats.totalOpenPositions,
      totalCapitalDeployed: stats.totalCapitalDeployed,
      positionMonitorStatus: positionMonitor.getStatus(),
    };
  }

  /**
   * Calculate percentile for a liquidation (for display purposes)
   */
  async calculateLiquidationPercentile(sizeUsd: number): Promise<number> {
    // Fetch up to 5000 recent liquidations for accurate percentile
    const recentLiquidations = await storage.getLiquidationEvents(5000);
    const values = recentLiquidations
      .map((l) => parseFloat(l.amount) * parseFloat(l.price))
      .filter((v) => !isNaN(v) && v > 0)
      .sort((a, b) => a - b);

    if (values.length === 0) {
      return 50; // Default if no data
    }

    // Calculate actual percentile by finding position in sorted array
    let position = 0;
    for (let i = 0; i < values.length; i++) {
      if (values[i] < sizeUsd) {
        position = i + 1;
      } else {
        break;
      }
    }

    // Calculate percentile (what % of values are below this one)
    const percentile = Math.round((position / values.length) * 100);

    // Return actual percentile (1-100)
    return Math.max(1, Math.min(100, percentile));
  }

  /**
   * Emergency stop - close all positions and disable trading
   */
  async emergencyStop(): Promise<void> {
    console.log("🚨 EMERGENCY STOP INITIATED");

    // Stop engine
    this.stop();

    // Disable trading
    await storage.upsertTradingConfig({ enabled: false });

    // Close all positions
    const result = await positionMonitor.manualCloseAll();

    console.log(
      `🚨 Emergency stop complete: ${result.closedCount} positions closed`
    );

    if (result.errors.length > 0) {
      console.error("Errors during emergency close:", result.errors);
    }
  }
}

export const tradingEngine = new TradingEngine();
