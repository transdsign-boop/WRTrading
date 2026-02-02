import type { PositionManager } from "./position-manager";
import type { OrderExecutor } from "./order-executor";
import { TpSlManager } from "./tp-sl-manager";
import { riskManager } from "./risk-manager";
import { storage } from "../storage";
import type { PositionWithPnL } from "./types";
import type { BybitClient } from "../bybit-client";
import { errorLogger } from "../error-logger";

export class PositionMonitor {
  private monitorInterval: NodeJS.Timeout | null = null;
  private tpSlUpdateInterval: NodeJS.Timeout | null = null;
  private reconciliationInterval: NodeJS.Timeout | null = null;
  private isMonitoring = false;
  private checkIntervalMs = 60000;
  private tpSlUpdateIntervalMs = 120000;
  private reconciliationIntervalMs = 300000;
  private bybitClient: BybitClient | null = null;
  private credentialId: string | undefined = undefined;
  private isSyncing = false;
  private isBanned = false;
  private bannedUntil: number = 0;

  // Track TP/SL placement attempts to prevent spam
  private tpSlPlacementTracker = new Map<string, { lastAttempt: number; failureCount: number }>();
  private TPSL_COOLDOWN_MS = 60000;

  // Track positions currently being closed to prevent duplicate close operations
  private closingPositions = new Set<string>();

  // Per-engine dependencies
  private positionManager: PositionManager | null = null;
  private orderExecutor: OrderExecutor | null = null;
  private tpSlManager: TpSlManager | null = null;

  setBybitClient(client: BybitClient, credentialId: string): void {
    this.bybitClient = client;
    this.credentialId = credentialId;
    this.tpSlManager = new TpSlManager(client, credentialId);
  }

  setDependencies(positionManager: PositionManager, orderExecutor: OrderExecutor): void {
    this.positionManager = positionManager;
    this.orderExecutor = orderExecutor;
  }

  /**
   * Determine close reason by checking Bybit exchange order history
   * Returns close reason and actual execution price from the filled order
   */
  async determineCloseReasonFromExchange(
    symbol: string,
    side: "LONG" | "SHORT",
    tpOrderId: string | null,
    slOrderId: string | null
  ): Promise<{ reason: "TAKE_PROFIT" | "STOP_LOSS" | "HUMAN_TRADE"; executionPrice: number | null }> {
    if (!this.bybitClient) return { reason: "HUMAN_TRADE", executionPrice: null };

    try {
      // Get recent orders for this symbol (last 5 minutes)
      const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
      const allOrders = await this.bybitClient.getAllOrders({
        symbol,
        startTime: fiveMinutesAgo,
        limit: 50
      });

      // Check for TP/SL triggered closes
      // On Bybit, position-level TP/SL create orders with stopOrderType
      const closeSide = side === "LONG" ? "Sell" : "Buy";

      for (const order of allOrders) {
        if (order.side !== closeSide) continue;
        if (order.orderStatus !== "Filled") continue;

        const fillPrice = parseFloat(order.avgPrice || order.price || "0");

        // Bybit marks TP/SL orders with stopOrderType
        if (order.stopOrderType === "TakeProfit" || order.orderType === "Market" && order.triggerBy) {
          // Check if this looks like a TP
          if (order.stopOrderType === "TakeProfit") {
            console.log(`✅ Confirmed: Position closed by Take Profit @ ${fillPrice}`);
            return { reason: "TAKE_PROFIT", executionPrice: fillPrice };
          }
        }

        if (order.stopOrderType === "StopLoss") {
          console.log(`✅ Confirmed: Position closed by Stop Loss @ ${fillPrice}`);
          return { reason: "STOP_LOSS", executionPrice: fillPrice };
        }

        // Also check reduceOnly market orders (manual close)
        if (order.reduceOnly === true || order.reduceOnly === "true") {
          console.log(`🧑 Position closed by reduce-only order @ ${fillPrice}`);
          return { reason: "HUMAN_TRADE", executionPrice: fillPrice };
        }
      }

      // No matching order found
      console.log(`🧑 No bot-placed order found for ${symbol} ${side} - marking as HUMAN_TRADE`);
      return { reason: "HUMAN_TRADE", executionPrice: null };
    } catch (error: any) {
      console.error(`Error checking order history: ${error.message}`);
      return { reason: "HUMAN_TRADE", executionPrice: null };
    }
  }

  /**
   * Update TP/SL for a specific symbol's open positions
   * Called from routes when strategy config changes
   */
  async updateTpSlForSymbol(symbol: string): Promise<void> {
    const openPositions = await storage.getOpenPositions(this.credentialId!);
    const symbolPositions = openPositions.filter(p => p.symbol === symbol);

    for (const pos of symbolPositions) {
      await this.ensureTpSlOrders(pos);
    }
  }

  /**
   * IMMEDIATELY ensure ALL positions have TP/SL protection
   * Called on startup to protect positions right away
   * On Bybit, we check the position's takeProfit/stopLoss fields directly
   */
  private async ensureAllPositionsProtected(): Promise<void> {
    if (!this.bybitClient || !this.tpSlManager) {
      console.warn("⚠️  Cannot ensure protection: client or manager not initialized");
      return;
    }

    try {
      console.log(`\n${'='.repeat(60)}`);
      console.log(`🛡️  IMMEDIATE TP/SL PROTECTION CHECK`);
      console.log(`${'='.repeat(60)}\n`);

      // Get all positions from Bybit
      const exchangePositions = await this.bybitClient.getPositions();
      // Bybit already filters out size=0 positions

      console.log(`Found ${exchangePositions.length} open position(s) on exchange\n`);

      if (exchangePositions.length === 0) {
        console.log(`✅ No positions to protect\n`);
        return;
      }

      let protectedCount = 0;
      let alreadyProtected = 0;

      for (const pos of exchangePositions) {
        const size = parseFloat(pos.size);
        const side = pos.side === "Buy" ? "LONG" : "SHORT";
        const entryPrice = parseFloat(pos.entryPrice);

        // Get strategy config
        const strategyConfig = await storage.getAssetStrategyConfig(pos.symbol, this.credentialId!);
        if (!strategyConfig) {
          console.log(`⚠️  ${pos.symbol} ${side}: No strategy config, skipping`);
          continue;
        }

        const tpPercent = parseFloat(strategyConfig.takeProfitPercent);
        const slPercent = parseFloat(strategyConfig.stopLossPercent);

        // On Bybit, check position.takeProfit and position.stopLoss fields directly
        const hasTP = pos.takeProfit && parseFloat(pos.takeProfit) > 0;
        const hasSL = pos.stopLoss && parseFloat(pos.stopLoss) > 0;

        if (hasTP && hasSL) {
          console.log(`✅ ${pos.symbol} ${side}: Already protected (TP=$${pos.takeProfit} SL=$${pos.stopLoss})`);
          alreadyProtected++;
          continue;
        }

        // PLACE TP/SL IMMEDIATELY
        console.log(`🚨 ${pos.symbol} ${side}: MISSING PROTECTION - placing now...`);
        try {
          await this.tpSlManager.ensurePositionHasTpSl(
            pos.symbol,
            side as "LONG" | "SHORT",
            size,
            entryPrice,
            tpPercent,
            slPercent
          );
          protectedCount++;
          console.log(`✅ ${pos.symbol} ${side}: NOW PROTECTED\n`);
        } catch (error: any) {
          console.error(`❌ ${pos.symbol} ${side}: Failed to protect - ${error.message}\n`);
        }
      }

      console.log(`\n${'='.repeat(60)}`);
      console.log(`📊 PROTECTION SUMMARY:`);
      console.log(`   Already protected: ${alreadyProtected}`);
      console.log(`   Just protected: ${protectedCount}`);
      console.log(`   Total positions: ${exchangePositions.length}`);
      console.log(`${'='.repeat(60)}\n`);

    } catch (error: any) {
      console.error(`❌ Error ensuring protection:`, error.message);
    }
  }

  /**
   * Start monitoring positions
   */
  start(intervalMs: number = 60000): void {
    if (this.isMonitoring) {
      console.log("Position monitor already running");
      return;
    }

    this.checkIntervalMs = Math.max(intervalMs, 60000);
    this.isMonitoring = true;

    console.log(`🔍 Position monitor mode: Optimized polling (Bybit)`);
    console.log(`   - Position sync: every ${this.checkIntervalMs / 1000}s`);
    console.log(`   - TP/SL updates: every ${this.tpSlUpdateIntervalMs / 1000}s`);
    console.log(`   - Reconciliation: every ${this.reconciliationIntervalMs / 1000}s`);

    // Run startup reconciliation immediately
    console.log(`🔧 Running startup reconciliation to ensure DB matches exchange...`);
    this.reconcileWithExchange();

    // CRITICAL: Immediately protect all positions with TP/SL
    console.log(`🚨 IMMEDIATE: Ensuring all positions have TP/SL protection...`);
    this.ensureAllPositionsProtected().catch(error => {
      console.error("❌ Error in immediate TP/SL protection:", error.message);
    });

    // Run monitoring tasks immediately
    this.checkPositions();
    this.updateTpSlOrders();

    // Then run on interval
    this.monitorInterval = setInterval(() => {
      this.checkPositions();
    }, this.checkIntervalMs);

    this.tpSlUpdateInterval = setInterval(() => {
      this.updateTpSlOrders();
    }, this.tpSlUpdateIntervalMs);

    this.reconciliationInterval = setInterval(() => {
      this.reconcileWithExchange();
    }, this.reconciliationIntervalMs);
  }

  /**
   * Stop monitoring positions
   */
  stop(): void {
    if (this.monitorInterval) {
      clearInterval(this.monitorInterval);
      this.monitorInterval = null;
    }

    if (this.tpSlUpdateInterval) {
      clearInterval(this.tpSlUpdateInterval);
      this.tpSlUpdateInterval = null;
    }

    if (this.reconciliationInterval) {
      clearInterval(this.reconciliationInterval);
      this.reconciliationInterval = null;
    }

    this.isMonitoring = false;
    console.log("🛑 Position monitor stopped");
  }

  /**
   * Check all open positions for TP/SL conditions
   */
  private async checkPositions(): Promise<void> {
    if (this.isBanned && Date.now() < this.bannedUntil) {
      const remainingTime = Math.ceil((this.bannedUntil - Date.now()) / 1000);
      console.warn(`⏸️  Skipping position check - banned for ${remainingTime} more seconds`);
      return;
    }

    try {
      // Sync with exchange positions (detect manual closes)
      await this.syncWithExchange();

      // Get all open positions
      const openPositions = await storage.getOpenPositions(this.credentialId!);

      if (openPositions.length === 0) {
        return;
      }

      // Get current prices for all symbols
      const symbolSet = new Set(openPositions.map((p) => p.symbol));
      const symbols = Array.from(symbolSet);
      const priceMap = await this.orderExecutor!.getCurrentPrices(symbols);

      // Check each position
      for (const position of openPositions) {
        const currentPrice = priceMap.get(position.symbol);

        if (!currentPrice) {
          console.warn(`⚠️  No price data for ${position.symbol}`);
          continue;
        }

        // Update position with current price
        await this.positionManager!.updatePositionPrice(position.id, currentPrice);

        // Get position with P&L
        const positionWithPnL = await this.positionManager!.getPositionWithPnL(
          position.id,
          currentPrice
        );

        if (!positionWithPnL) {
          continue;
        }

        // Check TP/SL conditions (monitoring only - Bybit handles execution)
        await this.checkTpSlConditions(positionWithPnL);
      }
    } catch (error: any) {
      if (error.message?.includes("418") || error.message?.includes("banned")) {
        console.error(`🚫 IP BANNED during position check: ${error.message}`);
        const match = error.message.match(/until (\d+)/);
        if (match) {
          this.bannedUntil = parseInt(match[1]);
          this.isBanned = true;
          console.log(`🛑 Stopping position monitor due to IP ban...`);
          this.stop();
        }
      }
      console.error("Error in position monitor:", error);
      errorLogger.logError("POSITION_MONITOR", "Error in position monitor", error.message, undefined, undefined, this.credentialId);
    }
  }

  /**
   * Ensure TP/SL orders exist for a position
   * On Bybit, this checks the position's takeProfit/stopLoss fields and uses setTradingStop()
   */
  private async ensureTpSlOrders(position: any): Promise<void> {
    try {
      if (!this.bybitClient) {
        console.error('Bybit client not initialized');
        return;
      }

      // Get the current position from Bybit to check TP/SL status
      const exchangePositions = await this.bybitClient.getPositions(position.symbol);

      const livePosition = exchangePositions.find(pos => {
        const side = pos.side === "Buy" ? "LONG" : "SHORT";
        return pos.symbol === position.symbol && side === position.side;
      });

      if (!livePosition) {
        console.error(`❌ Position ${position.symbol} ${position.side} not found on exchange, cannot set TP/SL`);
        return;
      }

      // Check if position already has TP/SL set
      const hasTP = livePosition.takeProfit && parseFloat(livePosition.takeProfit) > 0;
      const hasSL = livePosition.stopLoss && parseFloat(livePosition.stopLoss) > 0;

      if (hasTP && hasSL) {
        // TP/SL already set - update DB to match
        const needsUpdate =
          position.takeProfitOrderId !== 'active' ||
          position.stopLossOrderId !== 'active';

        if (needsUpdate) {
          await storage.updatePosition(position.id, {
            takeProfitOrderId: 'active',
            stopLossOrderId: 'active',
          });
          console.log(`✅ Updated ${position.symbol} ${position.side} - TP/SL already active on exchange`);
        }
        return;
      }

      // Missing TP or SL - need to set via setTradingStop()
      console.log(`⚠️  Position ${position.symbol} ${position.side} missing TP/SL on exchange (TP=${hasTP}, SL=${hasSL}) - setting now...`);

      // Get strategy config
      const strategyConfig = await storage.getAssetStrategyConfig(position.symbol, position.credentialId);
      if (!strategyConfig) {
        console.error(`❌ No strategy config found for ${position.symbol}`);
        return;
      }

      if (!strategyConfig.enabled) {
        console.log(`⏸️  Strategy for ${position.symbol} is disabled - skipping TP/SL placement`);
        return;
      }

      // Use LIVE entry price from exchange
      const liveEntryPrice = parseFloat(livePosition.entryPrice);
      const livePositionSize = parseFloat(livePosition.size);
      const side = position.side as "LONG" | "SHORT";
      const tpPercent = parseFloat(strategyConfig.takeProfitPercent);
      const slPercent = parseFloat(strategyConfig.stopLossPercent);

      console.log(`📊 Using LIVE entry price $${liveEntryPrice.toFixed(4)} to set TP/SL`);

      try {
        await this.tpSlManager!.ensurePositionHasTpSl(
          position.symbol,
          side,
          livePositionSize,
          liveEntryPrice,
          tpPercent,
          slPercent
        );

        // Update position with synced data
        let takeProfitPrice: number;
        let stopLossPrice: number;
        if (side === "LONG") {
          takeProfitPrice = liveEntryPrice * (1 + tpPercent / 100);
          stopLossPrice = liveEntryPrice * (1 - slPercent / 100);
        } else {
          takeProfitPrice = liveEntryPrice * (1 - tpPercent / 100);
          stopLossPrice = liveEntryPrice * (1 + slPercent / 100);
        }

        await storage.updatePosition(position.id, {
          entryPrice: liveEntryPrice.toString(),
          currentSize: livePositionSize.toString(),
          takeProfitPrice: takeProfitPrice.toString(),
          stopLossPrice: stopLossPrice.toString(),
          takeProfitOrderId: 'active',
          stopLossOrderId: 'active',
        });

        console.log(`✅ TP/SL set for ${position.symbol}: TP=$${takeProfitPrice.toFixed(4)}, SL=$${stopLossPrice.toFixed(4)}`);
      } catch (error: any) {
        if (error.message.includes("no longer exists")) {
          console.log(`ℹ️  ${position.symbol} position already closed, TP/SL not needed`);
        } else {
          console.error(`❌ Failed to set TP/SL for ${position.symbol}:`, error.message);
        }
      }
    } catch (error: any) {
      console.error(`Error ensuring TP/SL for position:`, error);
    }
  }

  /**
   * Check TP/SL conditions for a position
   * On Bybit, TP/SL are position-level and execute automatically
   * This is for monitoring/logging only
   */
  private async checkTpSlConditions(position: PositionWithPnL): Promise<void> {
    if (position.shouldTakeProfit) {
      console.log(
        `💰 TP level reached for ${position.symbol}: ${position.currentPrice} (target: ${position.takeProfitPrice}) - Bybit will execute`
      );
    }

    if (position.shouldStopLoss) {
      console.log(
        `⚠️  SL level reached for ${position.symbol}: ${position.currentPrice} (target: ${position.stopLossPrice}) - Bybit will execute`
      );
    }
  }

  /**
   * Close position with reason
   */
  private async closePositionWithReason(
    position: PositionWithPnL,
    reason: "TAKE_PROFIT" | "STOP_LOSS" | "MANUAL"
  ): Promise<void> {
    if (this.closingPositions.has(position.id)) {
      console.log(`⏳ Position ${position.symbol} ${position.side} is already being closed - skipping duplicate`);
      return;
    }

    this.closingPositions.add(position.id);

    try {
      await this.positionManager!.markPositionClosing(position.id);

      // Execute close order
      const closeResult = await this.orderExecutor!.closePosition(
        position.symbol,
        position.side,
        position.currentSize,
        position.id,
        reason,
        position.entryPrice
      );

      if (!closeResult.success) {
        console.error(
          `Failed to close position ${position.id}:`,
          closeResult.error
        );
        await storage.updatePosition(position.id, { status: "OPEN" });
        return;
      }

      const realizedPnl = position.unrealizedPnl;
      await this.positionManager!.closePosition(position.id, reason, realizedPnl);

      console.log(
        `📊 Position ${position.id} closed: ${reason}, P&L: $${realizedPnl.toFixed(2)} (${position.unrealizedPnlPercent.toFixed(2)}%)`
      );
    } catch (error: any) {
      console.error(`Error closing position ${position.id}:`, error);
      errorLogger.logError("POSITION_MONITOR", "Error closing position", error.message, position.symbol, position.id, this.credentialId);
    } finally {
      this.closingPositions.delete(position.id);
    }
  }

  /**
   * Manually close position
   */
  async manualClosePosition(positionId: string): Promise<{
    success: boolean;
    message: string;
  }> {
    try {
      const position = await this.positionManager!.getPositionWithPnL(positionId);

      if (!position) {
        return { success: false, message: "Position not found" };
      }

      if (position.status !== "OPEN") {
        return { success: false, message: `Position is ${position.status}, cannot close` };
      }

      await this.closePositionWithReason(position, "MANUAL");
      await this.forceSyncWithExchange();

      return {
        success: true,
        message: `Position closed with P&L: $${position.unrealizedPnl.toFixed(2)}`,
      };
    } catch (error: any) {
      return { success: false, message: error.message };
    }
  }

  /**
   * Manually close all positions
   */
  async manualCloseAll(): Promise<{
    success: boolean;
    closedCount: number;
    errors: string[];
  }> {
    const openPositions = await storage.getOpenPositions(this.credentialId!);
    const errors: string[] = [];
    let closedCount = 0;

    for (const position of openPositions) {
      const result = await this.manualClosePosition(position.id);
      if (result.success) {
        closedCount++;
      } else {
        errors.push(`${position.symbol}: ${result.message}`);
      }
    }

    return { success: errors.length === 0, closedCount, errors };
  }

  /**
   * Manually ensure all positions have TP/SL
   */
  async ensureAllPositionsHaveTpSl(): Promise<{
    checked: number;
    fixed: number;
    errors: string[];
  }> {
    const openPositions = await storage.getOpenPositions(this.credentialId!);
    const errors: string[] = [];
    let fixed = 0;

    console.log(`🔍 Checking ${openPositions.length} open positions for TP/SL...`);

    for (const position of openPositions) {
      try {
        const needsOrders = !position.takeProfitOrderId || !position.stopLossOrderId;
        if (needsOrders) {
          await this.ensureTpSlOrders(position);
          fixed++;
        }
      } catch (error: any) {
        errors.push(`${position.symbol}: ${error.message}`);
      }
    }

    console.log(`✅ TP/SL check complete: ${fixed} positions fixed, ${errors.length} errors`);

    return { checked: openPositions.length, fixed, errors };
  }

  /**
   * Force immediate sync with exchange (call after trades)
   */
  async forceSyncWithExchange(): Promise<void> {
    console.log("🔄 Force syncing database with exchange...");
    await this.syncWithExchange();
  }

  /**
   * Reconcile database with exchange on startup
   */
  async reconcileWithExchange(): Promise<void> {
    if (!this.bybitClient) {
      return;
    }

    try {
      console.log("🔧 RECONCILIATION: Checking for exchange positions missing from database...");

      const exchangePositions = await this.bybitClient.getPositions();
      const dbPositions = await storage.getOpenPositions(this.credentialId!);

      // Create a map of DB positions by symbol+side
      const dbPositionMap = new Map<string, any>();
      for (const dbPos of dbPositions) {
        const key = `${dbPos.symbol}-${dbPos.side}`;
        dbPositionMap.set(key, dbPos);
      }

      // Check each exchange position for missing DB record
      for (const exPos of exchangePositions) {
        const size = parseFloat(exPos.size);
        if (size < 0.0001) continue;

        const side = exPos.side === "Buy" ? "LONG" : "SHORT";
        const key = `${exPos.symbol}-${side}`;

        if (!dbPositionMap.has(key)) {
          // Import exchange position so it shows in the dashboard
          console.log(`📥 RECONCILIATION: Importing exchange position: ${exPos.symbol} ${side} (Size: ${size}, Entry: $${exPos.entryPrice})`);
          try {
            const entryPrice = parseFloat(exPos.entryPrice) || 0;
            const costUsd = size * entryPrice;
            const leverage = parseInt(exPos.leverage) || 1;

            await storage.createPosition({
              symbol: exPos.symbol,
              side: side,
              entryPrice: exPos.entryPrice,
              currentPrice: exPos.markPrice || exPos.entryPrice,
              currentSize: String(size),
              totalCostUsd: costUsd.toFixed(2),
              leverage: leverage,
              marginType: "cross",
              takeProfitPrice: exPos.takeProfit || "0",
              stopLossPrice: exPos.stopLoss || "0",
              unrealizedPnl: exPos.unrealisedPnl || "0",
              status: "OPEN",
              source: "EXCHANGE",
            }, this.credentialId!);
            console.log(`   ✅ Imported ${exPos.symbol} ${side} into database`);
          } catch (importErr: any) {
            console.error(`   ❌ Failed to import ${exPos.symbol} ${side}:`, importErr.message);
          }
        }
      }

      console.log(`✅ RECONCILIATION COMPLETE`);

    } catch (error: any) {
      console.error("Error in reconciliation:", error.message);
      errorLogger.logError("POSITION_MONITOR", "Error in reconciliation", error.message, undefined, undefined, this.credentialId);
    }
  }

  /**
   * Sync positions with exchange - detect manual closes
   */
  private async syncWithExchange(): Promise<void> {
    if (!this.bybitClient) {
      return;
    }

    if (this.isBanned && Date.now() < this.bannedUntil) {
      return;
    } else if (this.isBanned && Date.now() >= this.bannedUntil) {
      console.log(`✅ Ban expired, resuming operations`);
      this.isBanned = false;
      this.bannedUntil = 0;
    }

    if (this.isSyncing) {
      return;
    }

    this.isSyncing = true;

    try {
      // Get all positions from Bybit
      const exchangePositions = await this.bybitClient.getPositions();
      const dbPositions = await storage.getOpenPositions(this.credentialId!);

      // Create a map of exchange positions by symbol+side
      // Bybit: size is always positive, side is "Buy"/"Sell"
      const exchangePositionMap = new Map<string, { size: number; entryPrice: number; markPrice: number; unrealisedPnl: number; takeProfit: string; stopLoss: string }>();

      for (const p of exchangePositions) {
        const size = parseFloat(p.size);
        if (size > 0.0001) {
          const side = p.side === "Buy" ? "LONG" : "SHORT";
          const key = `${p.symbol}-${side}`;
          exchangePositionMap.set(key, {
            size,
            entryPrice: parseFloat(p.entryPrice),
            markPrice: parseFloat(p.markPrice),
            unrealisedPnl: parseFloat(p.unrealisedPnl),
            takeProfit: p.takeProfit,
            stopLoss: p.stopLoss,
          });
        }
      }

      // PHASE 1: Update all DB positions with live exchange data
      for (const dbPos of dbPositions) {
        const positionKey = `${dbPos.symbol}-${dbPos.side}`;
        const exchangeData = exchangePositionMap.get(positionKey);

        // Position no longer exists on exchange (closed by TP/SL or manually)
        if (!exchangeData) {
          console.log(`🔄 Position ${dbPos.symbol} ${dbPos.side} not on exchange - verifying close...`);

          if (this.closingPositions.has(dbPos.id)) {
            console.log(`⏳ Position ${dbPos.symbol} ${dbPos.side} is already being closed - skipping`);
            continue;
          }

          // Check if we already recorded a closing trade
          const positionTrades = await storage.getTradesByPosition(dbPos.id, this.credentialId!);
          const alreadyHasClosingTrade = positionTrades.some(t =>
            t.tradeType === "TAKE_PROFIT" || t.tradeType === "STOP_LOSS" || t.tradeType === "HUMAN_TRADE"
          );

          if (alreadyHasClosingTrade) {
            if (dbPos.status !== "CLOSED") {
              console.log(`🔧 Position ${dbPos.symbol} ${dbPos.side} has closing trade but status not updated - fixing...`);
              await this.positionManager!.closePosition(dbPos.id, "MANUAL", 0);
            }
            continue;
          }

          this.closingPositions.add(dbPos.id);

          // Determine close reason from exchange order history
          const closeResult = await this.determineCloseReasonFromExchange(
            dbPos.symbol,
            dbPos.side as "LONG" | "SHORT",
            dbPos.takeProfitOrderId,
            dbPos.stopLossOrderId
          );

          let executionPrice = closeResult.executionPrice;
          if (!executionPrice) {
            executionPrice = await this.orderExecutor!.getCurrentPrice(dbPos.symbol);
          }

          if (executionPrice) {
            const entryPrice = parseFloat(dbPos.entryPrice);
            const positionSize = parseFloat(dbPos.currentSize);
            let realizedPnl: number;

            if (dbPos.side === "LONG") {
              realizedPnl = (executionPrice - entryPrice) * positionSize;
            } else {
              realizedPnl = (entryPrice - executionPrice) * positionSize;
            }

            const closeSide = dbPos.side === "LONG" ? "SELL" : "BUY";

            await storage.createTrade({
              positionId: dbPos.id,
              tradeType: closeResult.reason,
              side: closeSide,
              symbol: dbPos.symbol,
              price: executionPrice.toString(),
              size: positionSize.toString(),
              costUsd: realizedPnl.toString(),
              leverage: null,
              exchangeOrderId: null,
              status: "executed" as const,
            }, this.credentialId!);

            const closeReason = closeResult.reason === "HUMAN_TRADE" ? "MANUAL" : closeResult.reason;
            await this.positionManager!.closePosition(
              dbPos.id,
              closeReason,
              realizedPnl
            );

            console.log(
              `✅ Position ${dbPos.symbol} ${dbPos.side} synced as closed - ${closeResult.reason} @ $${executionPrice.toFixed(4)} - P&L: $${realizedPnl.toFixed(2)}`
            );
          }

          this.closingPositions.delete(dbPos.id);
          continue;
        }

        // Position exists on exchange - update DB to match
        const dbSize = parseFloat(dbPos.currentSize);
        const dbEntry = parseFloat(dbPos.entryPrice);
        const dbPrice = parseFloat(dbPos.currentPrice || "0");
        const dbPnl = parseFloat(dbPos.unrealizedPnl || "0");

        const sizeChanged = Math.abs(exchangeData.size - dbSize) > 0.0001;
        const entryChanged = Math.abs(exchangeData.entryPrice - dbEntry) > 0.01;
        const priceChanged = Math.abs(exchangeData.markPrice - dbPrice) > 0.01;
        const pnlChanged = Math.abs(exchangeData.unrealisedPnl - dbPnl) > 0.01;

        const updates: any = {
          currentSize: exchangeData.size.toString(),
          entryPrice: exchangeData.entryPrice.toString(),
          currentPrice: exchangeData.markPrice.toString(),
          unrealizedPnl: exchangeData.unrealisedPnl.toString(),
          updatedAt: new Date(),
        };

        // If entry price changed, recalculate TP/SL
        if (entryChanged) {
          console.log(`🔄 ${dbPos.symbol} ${dbPos.side} - Entry changed: $${dbEntry} → $${exchangeData.entryPrice}`);

          const strategyConfig = await storage.getAssetStrategyConfig(dbPos.symbol, this.credentialId!);
          if (strategyConfig) {
            const tpPercent = parseFloat(strategyConfig.takeProfitPercent);
            const slPercent = parseFloat(strategyConfig.stopLossPercent);

            let newTp: number;
            let newSl: number;

            if (dbPos.side === "LONG") {
              newTp = exchangeData.entryPrice * (1 + tpPercent / 100);
              newSl = exchangeData.entryPrice * (1 - slPercent / 100);
            } else {
              newTp = exchangeData.entryPrice * (1 - tpPercent / 100);
              newSl = exchangeData.entryPrice * (1 + slPercent / 100);
            }

            updates.takeProfitPrice = newTp.toString();
            updates.stopLossPrice = newSl.toString();
            console.log(`   Recalculated TP/SL: TP=$${newTp.toFixed(2)}, SL=$${newSl.toFixed(2)}`);
          }
        }

        if (sizeChanged) {
          console.log(`🔄 ${dbPos.symbol} ${dbPos.side} - Size changed: ${dbSize} → ${exchangeData.size}`);
        }

        await storage.updatePosition(dbPos.id, updates);

        if (sizeChanged || entryChanged || priceChanged || pnlChanged) {
          console.log(`   ✅ DB synced with exchange - Size: ${exchangeData.size}, Entry: $${exchangeData.entryPrice.toFixed(2)}, PnL: $${exchangeData.unrealisedPnl.toFixed(2)}`);
        }
      }

      // PHASE 2: Verify TP/SL for all positions
      console.log(`\n🔍 Verifying TP/SL for all positions...`);
      const freshDbPositions = await storage.getOpenPositions(this.credentialId!);
      let missingCount = 0;

      for (const pos of freshDbPositions) {
        const posKey = `${pos.symbol}-${pos.side}`;
        const exchangeData = exchangePositionMap.get(posKey);

        if (!exchangeData) continue;

        const hasTP = exchangeData.takeProfit && parseFloat(exchangeData.takeProfit) > 0;
        const hasSL = exchangeData.stopLoss && parseFloat(exchangeData.stopLoss) > 0;

        if (!hasTP || !hasSL) {
          // Check cooldown
          const placementRecord = this.tpSlPlacementTracker.get(posKey);
          const isInCooldown = placementRecord && (Date.now() - placementRecord.lastAttempt < this.TPSL_COOLDOWN_MS);

          if (isInCooldown) {
            continue;
          }

          console.log(`❌ ${pos.symbol} ${pos.side} - Missing TP/SL! (TP=${hasTP}, SL=${hasSL})`);
          missingCount++;

          try {
            await this.ensureTpSlOrders(pos);
            this.tpSlPlacementTracker.set(posKey, {
              lastAttempt: Date.now(),
              failureCount: 0
            });
          } catch (error: any) {
            console.error(`   Failed to set TP/SL: ${error.message}`);
            const record = this.tpSlPlacementTracker.get(posKey);
            this.tpSlPlacementTracker.set(posKey, {
              lastAttempt: Date.now(),
              failureCount: (record?.failureCount || 0) + 1
            });
          }
        }
      }

      if (missingCount > 0) {
        console.log(`⚠️  ${missingCount} positions had missing TP/SL`);
      }

    } catch (error: any) {
      console.error("Error syncing with exchange:", error.message);
      errorLogger.logError("POSITION_MONITOR", "Error syncing with exchange", error.message, undefined, undefined, this.credentialId);
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Update TP/SL for all open positions
   * On Bybit, verify position.takeProfit/stopLoss fields are set
   */
  private async updateTpSlOrders(): Promise<void> {
    if (!this.bybitClient) return;

    try {
      const openPositions = await storage.getOpenPositions(this.credentialId!);
      if (openPositions.length === 0) return;

      // Get live positions from Bybit
      const exchangePositions = await this.bybitClient.getPositions();

      for (const pos of openPositions) {
        const side = pos.side;
        const bybitSide = side === "LONG" ? "Buy" : "Sell";

        const livePos = exchangePositions.find(ep =>
          ep.symbol === pos.symbol && ep.side === bybitSide
        );

        if (!livePos) continue;

        const hasTP = livePos.takeProfit && parseFloat(livePos.takeProfit) > 0;
        const hasSL = livePos.stopLoss && parseFloat(livePos.stopLoss) > 0;

        if (!hasTP || !hasSL) {
          const posKey = `${pos.symbol}-${pos.side}`;
          const placementRecord = this.tpSlPlacementTracker.get(posKey);
          const isInCooldown = placementRecord && (Date.now() - placementRecord.lastAttempt < this.TPSL_COOLDOWN_MS);

          if (isInCooldown) continue;

          console.log(`🔄 TP/SL update: ${pos.symbol} ${pos.side} missing TP/SL, setting...`);
          try {
            await this.ensureTpSlOrders(pos);
            this.tpSlPlacementTracker.set(posKey, { lastAttempt: Date.now(), failureCount: 0 });
          } catch (error: any) {
            console.error(`   Failed: ${error.message}`);
          }
        }
      }
    } catch (error: any) {
      console.error("Error updating TP/SL:", error.message);
    }
  }

  /**
   * Reconcile TP/SL orders (called by trading engine on schedule)
   */
  async reconcileTpSlOrders(): Promise<void> {
    if (!this.bybitClient || !this.isMonitoring) return;

    try {
      console.log(`\n${'='.repeat(60)}`);
      console.log(`🔄 TP/SL RECONCILIATION`);
      console.log(`${'='.repeat(60)}`);

      const openPositions = await storage.getOpenPositions(this.credentialId!);
      if (openPositions.length === 0) {
        console.log(`✅ No open positions to reconcile`);
        return;
      }

      const exchangePositions = await this.bybitClient.getPositions();
      let fixedCount = 0;

      for (const pos of openPositions) {
        const side = pos.side;
        const bybitSide = side === "LONG" ? "Buy" : "Sell";

        const livePos = exchangePositions.find(ep =>
          ep.symbol === pos.symbol && ep.side === bybitSide
        );

        if (!livePos) {
          console.log(`⚠️  ${pos.symbol} ${side}: Not found on exchange`);
          continue;
        }

        const hasTP = livePos.takeProfit && parseFloat(livePos.takeProfit) > 0;
        const hasSL = livePos.stopLoss && parseFloat(livePos.stopLoss) > 0;

        if (hasTP && hasSL) {
          console.log(`✅ ${pos.symbol} ${side}: TP=$${livePos.takeProfit} SL=$${livePos.stopLoss}`);
        } else {
          console.log(`❌ ${pos.symbol} ${side}: MISSING TP/SL - fixing...`);
          try {
            await this.ensureTpSlOrders(pos);
            fixedCount++;
          } catch (error: any) {
            console.error(`   Failed: ${error.message}`);
          }
        }
      }

      console.log(`\n📊 Reconciliation: ${openPositions.length} positions checked, ${fixedCount} fixed`);
      console.log(`${'='.repeat(60)}\n`);
    } catch (error: any) {
      console.error("Error in TP/SL reconciliation:", error.message);
    }
  }

  /**
   * Get monitor status
   */
  getStatus(): any {
    return {
      isMonitoring: this.isMonitoring,
      checkIntervalMs: this.checkIntervalMs,
      isBanned: this.isBanned,
      bannedUntil: this.bannedUntil,
      closingPositions: Array.from(this.closingPositions),
    };
  }
}
