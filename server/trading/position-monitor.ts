import type { PositionManager } from "./position-manager";
import type { OrderExecutor } from "./order-executor";
import { TpSlManager } from "./tp-sl-manager";
import { riskManager } from "./risk-manager";
import { storage } from "../storage";
import type { PositionWithPnL } from "./types";
import type { AsterClient } from "../aster-client";
import { errorLogger } from "../error-logger";
import { bybitMirrorManager } from "./bybit-mirror-manager";

export class PositionMonitor {
  private monitorInterval: NodeJS.Timeout | null = null;
  private tpSlUpdateInterval: NodeJS.Timeout | null = null;
  private orphanedOrderCleanupInterval: NodeJS.Timeout | null = null;
  private reconciliationInterval: NodeJS.Timeout | null = null;
  private isMonitoring = false;
  private checkIntervalMs = 60000; // 60 seconds - Balanced to avoid IP bans while staying responsive
  private tpSlUpdateIntervalMs = 120000; // 2 minutes for TP/SL updates (reduced frequency to prevent spam)
  private orphanedOrderCleanupIntervalMs = 300000; // 5 minutes for orphaned order cleanup
  private reconciliationIntervalMs = 300000; // 5 minutes for reconciliation (reduced to prevent spam)
  private asterClient: AsterClient | null = null;
  private credentialId: string | null = null;
  private isSyncing = false; // Prevent concurrent syncs
  private isBanned = false; // Track if IP is banned
  private bannedUntil: number = 0; // Timestamp when ban expires

  // Track TP/SL placement attempts to prevent spam (only successful placements)
  private tpSlPlacementTracker = new Map<string, { lastAttempt: number; failureCount: number }>();
  private TPSL_COOLDOWN_MS = 60000; // 1 minute cooldown after successful placement (allows retry next sync cycle on failure)

  // Track positions currently being closed to prevent duplicate close operations
  private closingPositions = new Set<string>();

  // Per-engine dependencies
  private positionManager: PositionManager | null = null;
  private orderExecutor: OrderExecutor | null = null;
  private tpSlManager: TpSlManager | null = null;

  setAsterClient(client: AsterClient, credentialId: string): void {
    this.asterClient = client;
    this.credentialId = credentialId;
    this.tpSlManager = new TpSlManager(client, credentialId);
  }

  setDependencies(positionManager: PositionManager, orderExecutor: OrderExecutor): void {
    this.positionManager = positionManager;
    this.orderExecutor = orderExecutor;
  }

  /**
   * Determine close reason by checking exchange order history
   * Returns close reason and actual execution price from the filled order
   */
  async determineCloseReasonFromExchange(
    symbol: string,
    side: "LONG" | "SHORT",
    tpOrderId: string | null,
    slOrderId: string | null
  ): Promise<{ reason: "TAKE_PROFIT" | "STOP_LOSS" | "HUMAN_TRADE"; executionPrice: number | null }> {
    if (!this.asterClient) return { reason: "HUMAN_TRADE", executionPrice: null };

    try {
      // Get recent orders for this symbol (last 5 minutes)
      const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
      const allOrders = await this.asterClient.getAllOrders({
        symbol,
        startTime: fiveMinutesAgo,
        limit: 50
      });

      // Check if our TP or SL order was filled
      for (const order of allOrders) {
        const fillPrice = parseFloat(order.avgPrice || order.price || "0");

        // Match by order ID if we have it (bot-placed orders will have matching IDs)
        if (tpOrderId && order.orderId?.toString() === tpOrderId && order.status === "FILLED") {
          console.log(`✅ Confirmed: Position closed by bot's Take Profit order ${tpOrderId} @ ${fillPrice}`);
          return { reason: "TAKE_PROFIT", executionPrice: fillPrice };
        }
        if (slOrderId && order.orderId?.toString() === slOrderId && order.status === "FILLED") {
          console.log(`✅ Confirmed: Position closed by bot's Stop Loss order ${slOrderId} @ ${fillPrice}`);
          return { reason: "STOP_LOSS", executionPrice: fillPrice };
        }

        // Also check by order type and side (in case order ID doesn't match but bot placed it)
        const closeSide = side === "LONG" ? "SELL" : "BUY";
        if (order.side === closeSide && order.status === "FILLED") {
          if (order.type === "TAKE_PROFIT_MARKET" || order.type === "TAKE_PROFIT") {
            console.log(`✅ Confirmed: Position closed by Take Profit order (type: ${order.type}) @ ${fillPrice}`);
            return { reason: "TAKE_PROFIT", executionPrice: fillPrice };
          }
          if (order.type === "STOP_MARKET" || order.type === "STOP") {
            console.log(`✅ Confirmed: Position closed by Stop Loss order (type: ${order.type}) @ ${fillPrice}`);
            return { reason: "STOP_LOSS", executionPrice: fillPrice };
          }
        }
      }

      // No bot-placed order found - this was a human trade on the exchange
      console.log(`🧑 No bot-placed order found for ${symbol} ${side} - marking as HUMAN_TRADE`);
      return { reason: "HUMAN_TRADE", executionPrice: null };
    } catch (error: any) {
      console.error(`Error checking order history: ${error.message}`);
      return { reason: "HUMAN_TRADE", executionPrice: null };
    }
  }

  /**
   * IMMEDIATELY ensure ALL positions have TP/SL protection
   * Called on startup to protect positions right away
   */
  private async ensureAllPositionsProtected(): Promise<void> {
    if (!this.asterClient || !this.tpSlManager) {
      console.warn("⚠️  Cannot ensure protection: client or manager not initialized");
      return;
    }

    try {
      console.log(`\n${'='.repeat(60)}`);
      console.log(`🛡️  IMMEDIATE TP/SL PROTECTION CHECK`);
      console.log(`${'='.repeat(60)}\n`);

      // Get all positions from exchange
      const exchangePositions = await this.asterClient.getPositions();
      const openPositions = exchangePositions.filter(pos => Math.abs(parseFloat(pos.positionAmt)) > 0);

      console.log(`Found ${openPositions.length} open position(s) on exchange\n`);

      if (openPositions.length === 0) {
        console.log(`✅ No positions to protect\n`);
        return;
      }

      // Check and protect each position
      let protectedCount = 0;
      let alreadyProtected = 0;

      for (const pos of openPositions) {
        const size = Math.abs(parseFloat(pos.positionAmt));
        const side = parseFloat(pos.positionAmt) > 0 ? 'LONG' : 'SHORT';
        const entryPrice = parseFloat(pos.entryPrice);

        // Get strategy config
        const strategyConfig = await storage.getAssetStrategyConfig(pos.symbol, this.credentialId!);
        if (!strategyConfig) {
          console.log(`⚠️  ${pos.symbol} ${side}: No strategy config, skipping`);
          continue;
        }

        const tpPercent = parseFloat(strategyConfig.takeProfitPercent);
        const slPercent = parseFloat(strategyConfig.stopLossPercent);

        // Check if position already has TP/SL orders
        const openOrders = await this.asterClient.getOpenOrders(pos.symbol);
        const closeSide = side === 'LONG' ? 'SELL' : 'BUY';

        const hasTP = openOrders.some(o =>
          o.side === closeSide &&
          (o.type === 'LIMIT' || o.type === 'TAKE_PROFIT' || o.type === 'TAKE_PROFIT_MARKET')
        );
        const hasSL = openOrders.some(o =>
          o.side === closeSide &&
          (o.type === 'STOP_MARKET' || o.type === 'STOP')
        );

        if (hasTP && hasSL) {
          console.log(`✅ ${pos.symbol} ${side}: Already protected (TP + SL exist)`);
          alreadyProtected++;
          continue;
        }

        // PLACE TP/SL IMMEDIATELY
        console.log(`🚨 ${pos.symbol} ${side}: MISSING PROTECTION - placing now...`);
        try {
          await this.tpSlManager.ensurePositionHasTpSl(
            pos.symbol,
            side,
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
      console.log(`   Total positions: ${openPositions.length}`);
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

    // Use the provided interval (minimum 60 seconds to prevent IP bans)
    this.checkIntervalMs = Math.max(intervalMs, 60000);
    this.isMonitoring = true;

    const mode = this.checkIntervalMs >= 240000 ? "WebSocket-assisted" : "Optimized polling";
    console.log(`🔍 Position monitor mode: ${mode}`);
    console.log(`   - Position sync: every ${this.checkIntervalMs / 1000}s`);
    console.log(`   - TP/SL updates: every ${this.tpSlUpdateIntervalMs / 1000}s`);
    console.log(`   - Order cleanup: every ${this.orphanedOrderCleanupIntervalMs / 1000}s`);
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
    this.cleanupOrphanedOrders();

    // Then run on interval
    this.monitorInterval = setInterval(() => {
      this.checkPositions();
    }, this.checkIntervalMs);

    // Separate interval for TP/SL updates
    this.tpSlUpdateInterval = setInterval(() => {
      this.updateTpSlOrders();
    }, this.tpSlUpdateIntervalMs);

    // Separate interval for orphaned order cleanup
    this.orphanedOrderCleanupInterval = setInterval(() => {
      this.cleanupOrphanedOrders();
    }, this.orphanedOrderCleanupIntervalMs);

    // Separate interval for reconciliation (ensures DB always matches exchange)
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

    if (this.orphanedOrderCleanupInterval) {
      clearInterval(this.orphanedOrderCleanupInterval);
      this.orphanedOrderCleanupInterval = null;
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
    // Check if we're banned before making any API calls
    if (this.isBanned && Date.now() < this.bannedUntil) {
      const remainingTime = Math.ceil((this.bannedUntil - Date.now()) / 1000);
      console.warn(`⏸️  Skipping position check - IP banned for ${remainingTime} more seconds`);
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

        // Check TP/SL conditions (monitoring only, orders are managed by update cycle)
        await this.checkTpSlConditions(positionWithPnL);
      }
    } catch (error: any) {
      // Handle 418 IP ban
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
   * If they're missing, place them (cleanup ensures exactly 1 TP and 1 SL)
   */
  private async ensureTpSlOrders(position: any): Promise<void> {
    try {
      if (!this.asterClient) {
        console.error('Aster client not initialized');
        return;
      }

      // Always fetch open orders from exchange to verify TP/SL orders exist
      const openOrders = await this.asterClient.getOpenOrders(position.symbol);

      // Filter for TP/SL orders for this position
      const tpSlOrders = openOrders.filter(order => {
        const isTpSlType =
          order.type === "TAKE_PROFIT" ||
          order.type === "STOP_MARKET" ||
          order.type === "STOP" ||
          // LIMIT orders with reduceOnly or positionSide are TP/SL orders
          (order.type === "LIMIT" && ((order as any).reduceOnly === true || (order.positionSide && order.positionSide !== "BOTH")));

        // In hedge mode, match position side
        if (order.positionSide && order.positionSide !== "BOTH") {
          return isTpSlType && order.positionSide === position.side;
        }

        return isTpSlType;
      });

      // Separate TP and SL orders
      const tpOrders = tpSlOrders.filter(order =>
        order.type === "TAKE_PROFIT" ||
        (order.type === "LIMIT" && ((order as any).reduceOnly === true || (order.positionSide && order.positionSide !== "BOTH")))
      );
      const slOrders = tpSlOrders.filter(order =>
        order.type === "STOP_MARKET" ||
        order.type === "STOP"
      );

      // If we have exactly 1 TP and 1 SL, update DB and return
      if (tpOrders.length === 1 && slOrders.length === 1) {
        const needsUpdate =
          position.takeProfitOrderId !== tpOrders[0].orderId.toString() ||
          position.stopLossOrderId !== slOrders[0].orderId.toString();

        if (needsUpdate) {
          await storage.updatePosition(position.id, {
            takeProfitOrderId: tpOrders[0].orderId.toString(),
            stopLossOrderId: slOrders[0].orderId.toString(),
          });
          console.log(`✅ Updated ${position.symbol} ${position.side} with existing TP/SL orders: TP=${tpOrders[0].orderId}, SL=${slOrders[0].orderId}`);
        }
        return;
      }

      // If we don't have exactly 1 TP and 1 SL, reconcile
      console.log(`⚠️  Position ${position.symbol} ${position.side} has ${tpOrders.length} TP and ${slOrders.length} SL orders on exchange - reconciling...`);

      // Fetch LIVE position from exchange to get actual entry price
      const exchangePositions = await this.asterClient.getPositions();

      const livePosition = exchangePositions.find(pos => {
        const matchesSymbol = pos.symbol === position.symbol;
        const hasPosition = parseFloat(pos.positionAmt) !== 0;

        // In hedge mode, match position side
        if (pos.positionSide && pos.positionSide !== "BOTH") {
          return matchesSymbol && hasPosition && pos.positionSide === position.side;
        }

        // In one-way mode, match by position amount direction
        const isLong = parseFloat(pos.positionAmt) > 0;
        const matchesSide = (position.side === "LONG" && isLong) || (position.side === "SHORT" && !isLong);
        return matchesSymbol && hasPosition && matchesSide;
      });

      if (!livePosition) {
        console.error(`❌ Position ${position.symbol} ${position.side} not found on exchange, cannot place TP/SL orders`);
        return;
      }

      // Use LIVE entry price from exchange
      const liveEntryPrice = parseFloat(livePosition.entryPrice);
      const livePositionSize = Math.abs(parseFloat(livePosition.positionAmt));
      const side = position.side as "LONG" | "SHORT";

      // Get strategy config to calculate TP/SL percentages using the POSITION'S credential ID
      if (!position.credentialId) {
        console.error(`❌ Position ${position.symbol} has no credentialId`);
        return;
      }

      const strategyConfig = await storage.getAssetStrategyConfig(position.symbol, position.credentialId);
      if (!strategyConfig) {
        console.error(`❌ No strategy config found for ${position.symbol} on credential ${position.credentialId}`);
        return;
      }

      // Only place TP/SL if the strategy is currently enabled
      if (!strategyConfig.enabled) {
        console.log(`⏸️  Strategy for ${position.symbol} is disabled - skipping TP/SL placement`);
        return;
      }

      const tpPercent = parseFloat(strategyConfig.takeProfitPercent);
      const slPercent = parseFloat(strategyConfig.stopLossPercent);

      // Calculate TP/SL from LIVE entry price
      let takeProfitPrice: number;
      let stopLossPrice: number;

      if (side === "LONG") {
        takeProfitPrice = liveEntryPrice * (1 + tpPercent / 100);
        stopLossPrice = liveEntryPrice * (1 - slPercent / 100);
      } else {
        takeProfitPrice = liveEntryPrice * (1 - tpPercent / 100);
        stopLossPrice = liveEntryPrice * (1 + slPercent / 100);
      }

      console.log(`📊 Using LIVE entry price $${liveEntryPrice.toFixed(4)} to place TP/SL orders`);

      try {
        // Use cleanup method to ensure exactly 1 TP and 1 SL
        const result = await this.orderExecutor!.cleanupAndPlaceTpSlOrders(
          position.symbol,
          side,
          livePositionSize,
          takeProfitPrice,
          stopLossPrice
        );

        // Update position with order IDs and sync with live exchange data
        await storage.updatePosition(position.id, {
          entryPrice: liveEntryPrice.toString(),
          currentSize: livePositionSize.toString(),
          takeProfitPrice: takeProfitPrice.toString(),
          stopLossPrice: stopLossPrice.toString(),
          takeProfitOrderId: result.takeProfitOrderId,
          stopLossOrderId: result.stopLossOrderId,
        });

        console.log(`✅ TP/SL orders placed for ${position.symbol}: TP=${result.takeProfitOrderId}, SL=${result.stopLossOrderId}`);

        // Mirror TP/SL to Bybit
        if (bybitMirrorManager.isAnyEnabled()) {
          console.log(`[BybitMirror] Mirroring TP/SL update for ${position.symbol}`);
          bybitMirrorManager.mirrorTpSlOrders({
            asterPositionId: position.id,
            symbol: position.symbol,
            positionSide: side,
            quantity: livePositionSize,
            takeProfitPrice,
            stopLossPrice,
          }).catch(err => console.error('[BybitMirror] TP/SL mirror failed:', err.message));
        }
      } catch (error: any) {
        // Position closed while we were processing - this is expected
        if (error.message.includes("no longer exists on exchange")) {
          console.log(`ℹ️  ${position.symbol} position already closed, TP/SL not needed`);
        } else {
          console.error(`❌ Failed to place TP/SL orders for ${position.symbol}:`, error.message);
        }
      }
    } catch (error: any) {
      console.error(`Error ensuring TP/SL orders for position:`, error);
    }
  }

  /**
   * Check TP/SL conditions for a position
   * Note: TP/SL are now handled by exchange orders, so we don't close manually
   * This method is kept for monitoring and fallback only
   */
  private async checkTpSlConditions(position: PositionWithPnL): Promise<void> {
    // TP/SL orders are placed at the exchange and will execute automatically
    // We only log if price is near TP/SL for monitoring purposes
    if (position.shouldTakeProfit) {
      console.log(
        `💰 TP level reached for ${position.symbol}: ${position.currentPrice} (target: ${position.takeProfitPrice}) - Exchange order should execute`
      );
    }

    if (position.shouldStopLoss) {
      console.log(
        `⚠️  SL level reached for ${position.symbol}: ${position.currentPrice} (target: ${position.stopLossPrice}) - Exchange order should execute`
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
    // Check if this position is already being closed (race condition prevention)
    if (this.closingPositions.has(position.id)) {
      console.log(`⏳ Position ${position.symbol} ${position.side} is already being closed - skipping duplicate`);
      return;
    }

    // Mark position as being closed
    this.closingPositions.add(position.id);

    try {
      // Mark as closing
      await this.positionManager!.markPositionClosing(position.id);

      // Cancel any remaining TP/SL orders at the exchange
      if (position.takeProfitOrderId || position.stopLossOrderId) {
        console.log(
          `🔄 Cancelling exchange TP/SL orders for ${position.symbol}...`
        );
        await this.orderExecutor!.cancelTpSlOrders(
          position.symbol,
          position.takeProfitOrderId ?? undefined,
          position.stopLossOrderId ?? undefined
        );
      }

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
        // Revert status
        await storage.updatePosition(position.id, { status: "OPEN" });
        return;
      }

      // Use the exchange's unrealized PnL as the realized PnL
      // This is more accurate as it accounts for funding fees, commissions, etc.
      const realizedPnl = position.unrealizedPnl;

      // Mark as closed
      await this.positionManager!.closePosition(position.id, reason, realizedPnl);

      console.log(
        `📊 Position ${position.id} closed: ${reason}, P&L: $${realizedPnl.toFixed(2)} (${position.unrealizedPnlPercent.toFixed(2)}%)`
      );

      // Mirror close to Bybit (non-blocking)
      if (bybitMirrorManager.isAnyEnabled()) {
        bybitMirrorManager.mirrorClose({
          asterPositionId: position.id,
          symbol: position.symbol,
          side: position.side as "LONG" | "SHORT",
          reason,
        }).catch(err => console.error('[BybitMirror] Close failed:', err.message));
      }
    } catch (error: any) {
      console.error(`Error closing position ${position.id}:`, error);
      errorLogger.logError("POSITION_MONITOR", "Error closing position", error.message, position.symbol, position.id, this.credentialId);
    } finally {
      // Always remove from closing set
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
        return {
          success: false,
          message: "Position not found",
        };
      }

      if (position.status !== "OPEN") {
        return {
          success: false,
          message: `Position is ${position.status}, cannot close`,
        };
      }

      await this.closePositionWithReason(position, "MANUAL");

      // CRITICAL: Force immediate sync after manual close
      await this.forceSyncWithExchange();

      return {
        success: true,
        message: `Position closed with P&L: $${position.unrealizedPnl.toFixed(2)}`,
      };
    } catch (error: any) {
      return {
        success: false,
        message: error.message,
      };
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

    return {
      success: errors.length === 0,
      closedCount,
      errors,
    };
  }

  /**
   * Manually ensure all positions have TP/SL orders
   */
  async ensureAllPositionsHaveTpSl(): Promise<{
    checked: number;
    fixed: number;
    errors: string[];
  }> {
    const openPositions = await storage.getOpenPositions(this.credentialId!);
    const errors: string[] = [];
    let fixed = 0;

    console.log(`🔍 Checking ${openPositions.length} open positions for TP/SL orders...`);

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

    return {
      checked: openPositions.length,
      fixed,
      errors,
    };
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
   * Creates missing DB records for exchange positions
   * PUBLIC: Can be called by WebSocket event handlers for real-time sync
   */
  async reconcileWithExchange(): Promise<void> {
    if (!this.asterClient) {
      return;
    }

    try {
      console.log("🔧 RECONCILIATION: Checking for exchange positions missing from database...");

      const exchangePositions = await this.asterClient.getPositions();
      const dbPositions = await storage.getOpenPositions(this.credentialId!);

      // Create a map of DB positions by symbol+side
      const dbPositionMap = new Map<string, any>();
      for (const dbPos of dbPositions) {
        const key = `${dbPos.symbol}-${dbPos.side}`;
        dbPositionMap.set(key, dbPos);
      }

      // Check each exchange position for missing DB record
      // DISABLED: Do not import positions - only track positions created from actual signals
      let created = 0;
      for (const exPos of exchangePositions) {
        const size = parseFloat(exPos.positionAmt);
        if (Math.abs(size) < 0.0001) continue;

        const side = size > 0 ? "LONG" : "SHORT";
        const key = `${exPos.symbol}-${side}`;

        if (!dbPositionMap.has(key)) {
          // Log warning but DO NOT import - positions should only come from trading signals
          console.log(`⚠️  RECONCILIATION: Found exchange position without DB record: ${exPos.symbol} ${side}`);
          console.log(`   ⏭️  SKIPPING IMPORT - positions should only be created from trading signals`);
          console.log(`   (Size: ${Math.abs(size)}, Entry: $${exPos.entryPrice}, PnL: $${exPos.unRealizedProfit})`);
          continue;

          // Get strategy config for this symbol (CRITICAL: Use this engine's credential ID)
          const configs = await storage.getAssetStrategyConfigs(this.credentialId!);
          const config = configs.find(c => c.symbol === exPos.symbol);

          if (!config) {
            console.log(`   ⚠️  No strategy config found for ${exPos.symbol} - cannot calculate TP/SL for imported position. Skipping import.`);
            errorLogger.logWarning("RECONCILIATION", `No strategy config for ${exPos.symbol} - skipping position import`, undefined, exPos.symbol, undefined, this.credentialId);
            continue;
          }

          const entryPrice = parseFloat(exPos.entryPrice);
          const tpPercent = parseFloat(config.takeProfitPercent);
          const slPercent = parseFloat(config.stopLossPercent);

          console.log(`   Using TP/SL settings from credential ${this.credentialId}: TP=${tpPercent}%, SL=${slPercent}%`);

          // Calculate TP/SL prices
          const tpPrice = side === "LONG"
            ? entryPrice * (1 + tpPercent / 100)
            : entryPrice * (1 - tpPercent / 100);
          const slPrice = side === "LONG"
            ? entryPrice * (1 - slPercent / 100)
            : entryPrice * (1 + slPercent / 100);

          // Create position record marked as IMPORTED
          const newPosition = await storage.createPosition({
            symbol: exPos.symbol,
            side,
            entryPrice: exPos.entryPrice,
            currentPrice: exPos.markPrice,
            currentSize: Math.abs(size).toString(),
            totalCostUsd: (Math.abs(size) * entryPrice / parseInt(exPos.leverage)).toString(),
            leverage: parseInt(exPos.leverage),
            marginType: "isolated",
            takeProfitPrice: tpPrice.toString(),
            stopLossPrice: slPrice.toString(),
            unrealizedPnl: exPos.unRealizedProfit,
            realizedPnl: "0",
            status: "OPEN",
            source: "IMPORTED", // Mark as imported from exchange
            asterPositionId: null,
            takeProfitOrderId: null,
            stopLossOrderId: null,
          }, this.credentialId!);

          created++;
          console.log(`✅ Created DB record for ${exPos.symbol} ${side} (IMPORTED)`);

          // Mirror to Bybit for imported positions
          if (bybitMirrorManager.isAnyEnabled()) {
            console.log(`[BybitMirror] Mirroring imported position ${exPos.symbol} ${side}`);
            // Get Aster account balance for proportional sizing
            let asterAccountBalance: number | undefined;
            try {
              const accountInfo = await this.asterClient!.getAccountInfo();
              asterAccountBalance = parseFloat(accountInfo.totalWalletBalance);
            } catch (e) {
              console.warn('[BybitMirror] Could not get Aster balance for proportional sizing');
            }
            bybitMirrorManager.mirrorEntry({
              asterPositionId: newPosition.id,
              symbol: exPos.symbol,
              side: side as "LONG" | "SHORT",
              size: Math.abs(size),
              entryPrice: entryPrice,
              leverage: parseInt(exPos.leverage),
              marginType: "isolated",
              takeProfitPrice: tpPrice,
              stopLossPrice: slPrice,
              asterAccountBalance,
            }).catch(err => console.error('[BybitMirror] Import mirror failed:', err.message));
          }

          // Immediately place TP/SL orders for the imported position
          if (this.orderExecutor) {
            try {
              console.log(`   Placing TP/SL orders for imported ${exPos.symbol} ${side}...`);

              const positionKey = `${exPos.symbol}-${side}`;

              const result = await this.orderExecutor.cleanupAndPlaceTpSlOrders(
                exPos.symbol,
                side,
                Math.abs(size),
                tpPrice,
                slPrice
              );

              // Update position with order IDs
              await storage.updatePosition(newPosition.id, {
                takeProfitOrderId: result.takeProfitOrderId,
                stopLossOrderId: result.stopLossOrderId,
              });

              console.log(`   ✅ TP/SL orders placed: TP=${result.takeProfitOrderId}, SL=${result.stopLossOrderId}`);

              // Record successful placement to apply cooldown (only after success)
              this.tpSlPlacementTracker.set(positionKey, {
                lastAttempt: Date.now(),
                failureCount: 0
              });
            } catch (error: any) {
              // Position closed while we were processing - this is expected
              if (error.message.includes("no longer exists on exchange")) {
                console.log(`   ℹ️ ${exPos.symbol} position already closed, TP/SL not needed`);
              } else {
                console.error(`   ⚠️ Failed to place TP/SL orders for imported position: ${error.message}`);
                errorLogger.logError("RECONCILIATION", "Failed to place TP/SL for imported position", error.message, exPos.symbol, undefined, this.credentialId);
              }
            }
          }
        }
      }

      // Note: Position import is disabled - only signal-generated positions are tracked
      console.log(`✅ RECONCILIATION COMPLETE: Only signal-generated positions are tracked`);

    } catch (error: any) {
      console.error("Error in reconciliation:", error.message);
      errorLogger.logError("POSITION_MONITOR", "Error in reconciliation", error.message, undefined, undefined, this.credentialId);
    }
  }

  /**
   * Sync positions with exchange - detect manual closes
   */
  private async syncWithExchange(): Promise<void> {
    if (!this.asterClient) {
      return;
    }

    // Check if we're currently IP banned
    if (this.isBanned && Date.now() < this.bannedUntil) {
      const remainingTime = Math.ceil((this.bannedUntil - Date.now()) / 1000);
      console.warn(`⏸️  Skipping sync - IP banned for ${remainingTime} more seconds`);
      return;
    } else if (this.isBanned && Date.now() >= this.bannedUntil) {
      console.log(`✅ IP ban expired, resuming operations`);
      this.isBanned = false;
      this.bannedUntil = 0;
    }

    // Prevent concurrent syncs
    if (this.isSyncing) {
      return;
    }

    this.isSyncing = true;

    try {
      // Get all positions from exchange
      const exchangePositions = await this.asterClient.getPositions();

      // Get our open positions from database
      const dbPositions = await storage.getOpenPositions(this.credentialId!);

      // Create a map of exchange positions by symbol+side (for hedge mode support)
      const exchangePositionMap = new Map<string, { size: number; entryPrice: number; positionSide: string }>();

      for (const p of exchangePositions) {
        const size = parseFloat(p.positionAmt);
        if (Math.abs(size) > 0.0001) {
          const side = size > 0 ? "LONG" : "SHORT";
          const key = `${p.symbol}-${side}`;
          exchangePositionMap.set(key, {
            size: Math.abs(size),
            entryPrice: parseFloat(p.entryPrice),
            positionSide: p.positionSide || side,
          });
        }
      }

      // PHASE 1: Update all DB positions with live exchange data
      console.log(`🔄 Syncing ${dbPositions.length} DB positions with exchange...`);

      for (const dbPos of dbPositions) {
        const positionKey = `${dbPos.symbol}-${dbPos.side}`;

        // Find matching position on exchange
        const exchangePos = exchangePositions.find(ep => {
          const size = parseFloat(ep.positionAmt);
          if (Math.abs(size) < 0.0001) return false;
          const side = size > 0 ? "LONG" : "SHORT";
          return ep.symbol === dbPos.symbol && side === dbPos.side;
        });

        // Position no longer exists on exchange (closed by TP/SL)
        if (!exchangePos) {
          console.log(`🔄 Position ${dbPos.symbol} ${dbPos.side} not on exchange - verifying close...`);

          // Check if this position is already being closed (race condition prevention)
          if (this.closingPositions.has(dbPos.id)) {
            console.log(`⏳ Position ${dbPos.symbol} ${dbPos.side} is already being closed - skipping`);
            continue;
          }

          // Check if we already recorded a closing trade for this position
          // IMPORTANT: Check only for closing trade, NOT position status - prevents race condition duplicates
          const positionTrades = await storage.getTradesByPosition(dbPos.id, this.credentialId!);
          const alreadyHasClosingTrade = positionTrades.some(t =>
            t.tradeType === "TAKE_PROFIT" || t.tradeType === "STOP_LOSS" || t.tradeType === "HUMAN_TRADE"
          );

          if (alreadyHasClosingTrade) {
            // If trade exists but position still open, just close the position without creating another trade
            if (dbPos.status !== "CLOSED") {
              console.log(`🔧 Position ${dbPos.symbol} ${dbPos.side} has closing trade but status not updated - fixing...`);
              await this.positionManager!.closePosition(dbPos.id, "MANUAL", 0);
            } else {
              console.log(`✓ Position ${dbPos.symbol} ${dbPos.side} already has closing trade recorded - skipping duplicate`);
            }
            continue;
          }

          // Mark position as being closed to prevent concurrent close attempts
          this.closingPositions.add(dbPos.id);

          // Determine actual close reason and execution price by checking exchange order history
          const closeResult = await this.determineCloseReasonFromExchange(
            dbPos.symbol,
            dbPos.side as "LONG" | "SHORT",
            dbPos.takeProfitOrderId,
            dbPos.stopLossOrderId
          );

          // Use actual fill price from exchange, fallback to current market price
          let executionPrice = closeResult.executionPrice;
          if (!executionPrice) {
            executionPrice = await this.orderExecutor!.getCurrentPrice(dbPos.symbol);
          }

          if (executionPrice) {
            // Calculate P&L from actual execution price
            const entryPrice = parseFloat(dbPos.entryPrice);
            const positionSize = parseFloat(dbPos.currentSize);
            let realizedPnl: number;

            if (dbPos.side === "LONG") {
              realizedPnl = (executionPrice - entryPrice) * positionSize;
            } else {
              realizedPnl = (entryPrice - executionPrice) * positionSize;
            }

            // Determine close side (opposite of position side)
            const closeSide = dbPos.side === "LONG" ? "SELL" : "BUY";

            // Record closing trade for trade history with actual fill price
            const tradeData = {
              positionId: dbPos.id,
              tradeType: closeResult.reason,
              side: closeSide,
              symbol: dbPos.symbol,
              price: executionPrice.toString(),
              size: positionSize.toString(),
              costUsd: realizedPnl.toString(), // Store PnL for closing trades
              leverage: null,
              asterOrderId: null,
              status: "executed" as const,
            };

            await storage.createTrade(tradeData, this.credentialId!);

            // Mark as closed - map HUMAN_TRADE to MANUAL
            const closeReason = closeResult.reason === "HUMAN_TRADE" ? "MANUAL" : closeResult.reason;
            await this.positionManager!.closePosition(
              dbPos.id,
              closeReason,
              realizedPnl
            );

            console.log(
              `✅ Position ${dbPos.symbol} ${dbPos.side} synced as closed - ${closeResult.reason} @ $${executionPrice.toFixed(4)} - P&L: $${realizedPnl.toFixed(2)}`
            );

            // Mirror close to Bybit
            if (bybitMirrorManager.isAnyEnabled()) {
              console.log(`[BybitMirror] Mirroring synced close for ${dbPos.symbol} ${dbPos.side}`);
              bybitMirrorManager.mirrorClose({
                asterPositionId: dbPos.id,
                symbol: dbPos.symbol,
                side: dbPos.side as "LONG" | "SHORT",
                reason: closeReason,
              }).catch(err => console.error('[BybitMirror] Sync close mirror failed:', err.message));
            }
          }

          // Remove from closing set after successful close
          this.closingPositions.delete(dbPos.id);
          continue;
        }

        // Position exists on exchange - ALWAYS update DB to match exchange (exchange is source of truth)
        const exchangeSize = Math.abs(parseFloat(exchangePos.positionAmt));
        const exchangeEntry = parseFloat(exchangePos.entryPrice);
        const exchangePrice = parseFloat(exchangePos.markPrice);
        const exchangePnl = parseFloat(exchangePos.unRealizedProfit);

        const dbSize = parseFloat(dbPos.currentSize);
        const dbEntry = parseFloat(dbPos.entryPrice);
        const dbPrice = parseFloat(dbPos.currentPrice || "0");
        const dbPnl = parseFloat(dbPos.unrealizedPnl || "0");

        // Check what changed
        const sizeChanged = Math.abs(exchangeSize - dbSize) > 0.0001;
        const entryChanged = Math.abs(exchangeEntry - dbEntry) > 0.01;
        const priceChanged = Math.abs(exchangePrice - dbPrice) > 0.01;
        const pnlChanged = Math.abs(exchangePnl - dbPnl) > 0.01;

        // Always update DB with exchange data
        const updates: any = {
          currentSize: exchangeSize.toString(),
          entryPrice: exchangeEntry.toString(),
          currentPrice: exchangePrice.toString(),
          unrealizedPnl: exchangePnl.toString(),
          updatedAt: new Date(),
        };

        // If entry price changed, recalculate TP/SL from new entry price
        if (entryChanged) {
          console.log(`🔄 ${dbPos.symbol} ${dbPos.side} - Entry changed: $${dbEntry} → $${exchangeEntry}`);

          // Get strategy config to recalculate TP/SL
          const strategyConfig = await storage.getAssetStrategyConfig(dbPos.symbol, this.credentialId!);
          if (strategyConfig) {
            const tpPercent = parseFloat(strategyConfig.takeProfitPercent);
            const slPercent = parseFloat(strategyConfig.stopLossPercent);

            // Recalculate TP/SL from new entry price
            let newTp: number;
            let newSl: number;

            if (dbPos.side === "LONG") {
              newTp = exchangeEntry * (1 + tpPercent / 100);
              newSl = exchangeEntry * (1 - slPercent / 100);
            } else {
              newTp = exchangeEntry * (1 - tpPercent / 100);
              newSl = exchangeEntry * (1 + slPercent / 100);
            }

            updates.takeProfitPrice = newTp.toString();
            updates.stopLossPrice = newSl.toString();

            console.log(`   Recalculated TP/SL: TP=$${newTp.toFixed(2)}, SL=$${newSl.toFixed(2)}`);
          }
        }

        if (sizeChanged) {
          console.log(`🔄 ${dbPos.symbol} ${dbPos.side} - Size changed: ${dbSize} → ${exchangeSize}`);
        }

        // Update position in database to match exchange
        await storage.updatePosition(dbPos.id, updates);

        if (sizeChanged || entryChanged || priceChanged || pnlChanged) {
          console.log(`   ✅ DB synced with exchange - Size: ${exchangeSize}, Entry: $${exchangeEntry.toFixed(2)}, PnL: $${exchangePnl.toFixed(2)}`);
        }
      }

      // PHASE 2: Check for exchange positions not in DB (should import them)
      console.log(`\n🔍 Checking for exchange positions not in DB...`);
      const dbPositionKeys = new Set(dbPositions.map(p => `${p.symbol}-${p.side}`));

      for (const ep of exchangePositions) {
        const size = parseFloat(ep.positionAmt);
        if (Math.abs(size) < 0.0001) continue;

        const side = size > 0 ? "LONG" : "SHORT";
        const key = `${ep.symbol}-${side}`;

        if (!dbPositionKeys.has(key)) {
          console.log(`⚠️  Found position on exchange not in DB: ${ep.symbol} ${side} (Size: ${Math.abs(size)}, Entry: $${ep.entryPrice}, PnL: $${ep.unRealizedProfit})`);
          console.log(`   This position will be imported by the trading engine reconciliation`);
        }
      }

      // PHASE 3: CRITICAL - Verify ALL positions have TP/SL orders (with cooldown to prevent spam)
      console.log(`\n🔍 CRITICAL: Verifying TP/SL orders for all positions...`);
      const freshDbPositions = await storage.getOpenPositions(this.credentialId!);
      let missingOrderCount = 0;
      let skippedDueToCooldown = 0;

      for (const pos of freshDbPositions) {
        try {
          const orders = await this.asterClient!.getOpenOrders(pos.symbol);
          const closeSide = pos.side === "LONG" ? "SELL" : "BUY";

          const tpOrders = orders.filter(o =>
            o.side === closeSide &&
            (o.type === "TAKE_PROFIT_MARKET" || o.type === "TAKE_PROFIT" ||
             (o.type === "LIMIT" && ((o as any).reduceOnly === true || (o.positionSide && o.positionSide !== "BOTH"))))
          );

          const slOrders = orders.filter(o =>
            o.side === closeSide &&
            (o.type === "STOP_MARKET" || o.type === "STOP")
          );

          if (tpOrders.length === 0 || slOrders.length === 0) {
            // Check cooldown to prevent spam (use the same tracker as updateTpSlOrders)
            const positionKey = `${pos.symbol}-${pos.side}`;
            const placementRecord = this.tpSlPlacementTracker.get(positionKey);
            const isInCooldown = placementRecord && (Date.now() - placementRecord.lastAttempt < this.TPSL_COOLDOWN_MS);

            if (isInCooldown) {
              skippedDueToCooldown++;
              console.log(`⏸️  ${pos.symbol} ${pos.side} - Missing orders but in cooldown (${Math.ceil((this.TPSL_COOLDOWN_MS - (Date.now() - placementRecord.lastAttempt)) / 1000)}s remaining)`);
              continue;
            }

            console.log(`❌ ${pos.symbol} ${pos.side} - Missing orders! TP: ${tpOrders.length}, SL: ${slOrders.length}`);
            console.log(`   🚨 URGENT: Triggering immediate TP/SL placement...`);
            missingOrderCount++;

            try {
              // Immediately trigger TP/SL update for this symbol
              await this.updateTpSlForSymbol(pos.symbol);

              // Only record successful placement to prevent retries being blocked
              this.tpSlPlacementTracker.set(positionKey, {
                lastAttempt: Date.now(),
                failureCount: 0
              });
            } catch (error: any) {
              // Don't record in tracker on failure - allow retry next cycle
              console.error(`   ❌ Failed to place TP/SL for ${pos.symbol} ${pos.side}:`, error.message);
            }
          }
        } catch (error: any) {
          console.error(`Failed to verify orders for ${pos.symbol} ${pos.side}:`, error.message);
        }
      }

      if (missingOrderCount === 0 && skippedDueToCooldown === 0) {
        console.log(`✅ All ${freshDbPositions.length} positions have TP/SL orders`);
      } else if (missingOrderCount > 0) {
        console.log(`⚠️  Fixed ${missingOrderCount} positions with missing TP/SL orders${skippedDueToCooldown > 0 ? ` (${skippedDueToCooldown} skipped due to cooldown)` : ''}`);
      } else {
        console.log(`⏸️  ${skippedDueToCooldown} positions with missing orders are in cooldown`);
      }
    } catch (error: any) {
      // Handle 418 IP ban errors
      if (error.message?.includes("418") || error.message?.includes("banned")) {
        console.error(`🚫 IP BANNED: ${error.message}`);

        // Extract ban expiry timestamp from error message
        const match = error.message.match(/until (\d+)/);
        if (match) {
          this.bannedUntil = parseInt(match[1]);
          this.isBanned = true;
          const waitTime = Math.ceil((this.bannedUntil - Date.now()) / 1000);
          console.error(`⏸️  IP banned for ${waitTime} seconds. Stopping all REST API polling.`);
          console.error(`💡 TIP: Use WebSocket streams for real-time updates to avoid bans.`);

          // Stop the monitor to prevent further API calls
          console.log(`🛑 Stopping position monitor due to IP ban...`);
          this.stop();
        }
      }

      console.error("Error syncing with exchange:", error.message);
      errorLogger.logError("POSITION_MONITOR", "Error syncing with exchange", error.message, undefined, undefined, this.credentialId);
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Get monitor status
   */
  getStatus(): {
    isMonitoring: boolean;
    intervalMs: number;
  } {
    return {
      isMonitoring: this.isMonitoring,
      intervalMs: this.checkIntervalMs,
    };
  }

  /**
   * Reconcile TP/SL orders - ensures ALL positions have correct TP/SL orders placed
   * This is a comprehensive check that verifies orders exist on exchange and match strategy settings
   * Runs every 1 minute for maximum safety
   */
  async reconcileTpSlOrders(): Promise<void> {
    if (!this.asterClient) {
      console.warn('⚠️  Aster client not initialized, skipping TP/SL reconciliation');
      return;
    }

    // Check if we're banned
    if (this.isBanned && Date.now() < this.bannedUntil) {
      const remainingTime = Math.ceil((this.bannedUntil - Date.now()) / 1000);
      console.warn(`⏸️  Skipping TP/SL reconciliation - IP banned for ${remainingTime} more seconds`);
      return;
    }

    try {
      console.log(`🔍 [${this.credentialId?.slice(0, 8)}] Starting TP/SL reconciliation...`);

      // Get all open positions for this credential
      const openPositions = await storage.getOpenPositions(this.credentialId!);

      if (openPositions.length === 0) {
        console.log(`   No open positions to reconcile`);
        return;
      }

      console.log(`   Checking ${openPositions.length} position(s)...`);

      // Fetch all exchange positions and orders ONCE for efficiency
      const exchangePositions = await this.asterClient.getPositions();
      const allOpenOrdersBySymbol = new Map<string, any[]>();
      const symbols = new Set(openPositions.map(p => p.symbol));

      for (const symbol of symbols) {
        try {
          const orders = await this.asterClient.getOpenOrders(symbol);
          allOpenOrdersBySymbol.set(symbol, orders);
        } catch (error: any) {
          console.error(`   ⚠️ Failed to fetch orders for ${symbol}: ${error.message}`);
        }
      }

      let fixed = 0;
      let verified = 0;
      let skipped = 0;

      for (const position of openPositions) {
        try {
          // Verify position has credentialId
          if (!position.credentialId) {
            console.error(`   ❌ Position ${position.symbol} has no credentialId, skipping`);
            skipped++;
            continue;
          }

          // Get strategy config for THIS position's account
          const strategyConfig = await storage.getAssetStrategyConfig(position.symbol, position.credentialId);

          if (!strategyConfig) {
            console.log(`   ⚠️ No strategy config for ${position.symbol} on credential ${position.credentialId.slice(0, 8)}, skipping`);
            skipped++;
            continue;
          }

          // Skip if strategy is disabled
          if (!strategyConfig.enabled) {
            console.log(`   ⏸️  Strategy for ${position.symbol} is disabled, skipping`);
            skipped++;
            continue;
          }

          // Find the LIVE exchange position
          const livePosition = exchangePositions.find(pos => {
            const matchesSymbol = pos.symbol === position.symbol;
            const hasPosition = parseFloat(pos.positionAmt) !== 0;

            // In hedge mode, match position side
            if (pos.positionSide && pos.positionSide !== "BOTH") {
              return matchesSymbol && hasPosition && pos.positionSide === position.side;
            }

            // In one-way mode, match by position amount direction
            const isLong = parseFloat(pos.positionAmt) > 0;
            const matchesSide = (position.side === "LONG" && isLong) || (position.side === "SHORT" && !isLong);
            return matchesSymbol && hasPosition && matchesSide;
          });

          if (!livePosition) {
            console.log(`   ⚠️ Position ${position.symbol} ${position.side} not found on exchange (likely closed), skipping`);
            skipped++;
            continue;
          }

          // Get open orders for this symbol
          const openOrders = allOpenOrdersBySymbol.get(position.symbol) || [];

          // Check for existing TP/SL orders
          const side = position.side as "LONG" | "SHORT";
          const closeSide = side === "LONG" ? "SELL" : "BUY";

          const tpOrder = openOrders.find(o =>
            o.side === closeSide &&
            (o.type === "TAKE_PROFIT_MARKET" || o.type === "TAKE_PROFIT") &&
            o.positionSide === position.side
          );

          const slOrder = openOrders.find(o =>
            o.side === closeSide &&
            (o.type === "STOP_MARKET" || o.type === "STOP") &&
            o.positionSide === position.side
          );

          // Calculate expected TP/SL from strategy config
          const liveEntryPrice = parseFloat(livePosition.entryPrice);
          const livePositionSize = Math.abs(parseFloat(livePosition.positionAmt));
          const tpPercent = parseFloat(strategyConfig.takeProfitPercent);
          const slPercent = parseFloat(strategyConfig.stopLossPercent);

          let expectedTpPrice: number;
          let expectedSlPrice: number;

          if (side === "LONG") {
            expectedTpPrice = liveEntryPrice * (1 + tpPercent / 100);
            expectedSlPrice = liveEntryPrice * (1 - slPercent / 100);
          } else {
            expectedTpPrice = liveEntryPrice * (1 - tpPercent / 100);
            expectedSlPrice = liveEntryPrice * (1 + slPercent / 100);
          }

          // If both orders exist, verify they match strategy settings
          if (tpOrder && slOrder) {
            const actualTpPrice = parseFloat(tpOrder.stopPrice || tpOrder.price);
            const actualSlPrice = parseFloat(slOrder.stopPrice || slOrder.price);

            // Check if prices match (within 0.1% tolerance for rounding)
            const tpMatches = Math.abs((actualTpPrice - expectedTpPrice) / expectedTpPrice) < 0.001;
            const slMatches = Math.abs((actualSlPrice - expectedSlPrice) / expectedSlPrice) < 0.001;

            if (tpMatches && slMatches) {
              verified++;
              continue;
            }

            // Orders exist but prices don't match - need to update
            console.log(`   🔄 ${position.symbol} ${position.side}: TP/SL prices don't match strategy settings`);
            console.log(`      Expected: TP=$${expectedTpPrice.toFixed(4)} (${tpPercent}%), SL=$${expectedSlPrice.toFixed(4)} (${slPercent}%)`);
            console.log(`      Actual: TP=$${actualTpPrice.toFixed(4)}, SL=$${actualSlPrice.toFixed(4)}`);
          } else {
            // Orders are missing or incomplete
            console.log(`   🔧 ${position.symbol} ${position.side}: Missing ${!tpOrder ? 'TP' : ''} ${!slOrder ? 'SL' : ''} orders`);
          }

          // Place/update TP/SL orders with correct prices from strategy config
          if (this.orderExecutor) {
            const result = await this.orderExecutor.cleanupAndPlaceTpSlOrders(
              position.symbol,
              side,
              livePositionSize,
              expectedTpPrice,
              expectedSlPrice
            );

            // Update position with correct order IDs and prices
            await storage.updatePosition(position.id, {
              entryPrice: liveEntryPrice.toString(),
              currentSize: livePositionSize.toString(),
              takeProfitPrice: expectedTpPrice.toString(),
              stopLossPrice: expectedSlPrice.toString(),
              takeProfitOrderId: result.takeProfitOrderId,
              stopLossOrderId: result.stopLossOrderId,
            });

            console.log(`   ✅ Updated ${position.symbol} ${position.side}: TP=${result.takeProfitOrderId} ($${expectedTpPrice.toFixed(4)}), SL=${result.stopLossOrderId} ($${expectedSlPrice.toFixed(4)})`);
            fixed++;
          } else {
            console.error(`   ❌ No order executor available to fix ${position.symbol}`);
            skipped++;
          }

        } catch (error: any) {
          if (error.message.includes("no longer exists on exchange")) {
            console.log(`   ℹ️ ${position.symbol} position closed during reconciliation`);
          } else {
            console.error(`   ❌ Error reconciling ${position.symbol}:`, error.message);
            errorLogger.logError("TP_SL_RECONCILIATION", `Failed to reconcile ${position.symbol}`, error.message, position.symbol, undefined, this.credentialId);
          }
          skipped++;
        }
      }

      console.log(`✅ [${this.credentialId?.slice(0, 8)}] Reconciliation complete: ${verified} verified, ${fixed} fixed, ${skipped} skipped`);

    } catch (error: any) {
      console.error(`❌ Error in TP/SL reconciliation:`, error.message);
      errorLogger.logError("TP_SL_RECONCILIATION", "Reconciliation failed", error.message, undefined, undefined, this.credentialId);
    }
  }

  /**
   * Update TP/SL orders for all positions based on current entry prices
   * This runs every 5 minutes to adjust TP/SL after DCA entries
   */
  private async updateTpSlOrders(): Promise<void> {
    // Check if we're banned before making any API calls
    if (this.isBanned && Date.now() < this.bannedUntil) {
      const remainingTime = Math.ceil((this.bannedUntil - Date.now()) / 1000);
      console.warn(`⏸️  Skipping TP/SL update - IP banned for ${remainingTime} more seconds`);
      return;
    }

    try {
      const openPositions = await storage.getOpenPositions(this.credentialId!);

      if (openPositions.length === 0) {
        return;
      }

      if (!this.asterClient) {
        console.warn('⚠️  Aster client not initialized, skipping TP/SL update');
        return;
      }

      // Fetch LIVE positions from exchange to get actual entry prices
      const exchangePositions = await this.asterClient.getPositions();

      // Fetch all open orders ONCE to verify TP/SL orders exist (more efficient than per-position fetches)
      const allOpenOrdersBySymbol = new Map<string, any[]>();
      const symbols = new Set(openPositions.map(p => p.symbol));

      for (const symbol of symbols) {
        const orders = await this.asterClient!.getOpenOrders(symbol);
        allOpenOrdersBySymbol.set(symbol, orders);
      }

      for (const position of openPositions) {
        try {
          // Get strategy config for THIS position's credential and symbol
          if (!position.credentialId) {
            console.error(`❌ Position ${position.symbol} has no credentialId, skipping TP/SL update`);
            continue;
          }

          const strategyConfig = await storage.getAssetStrategyConfig(position.symbol, position.credentialId);
          if (!strategyConfig) {
            continue;
          }

          // Only update TP/SL if the strategy is enabled for this account
          if (!strategyConfig.enabled) {
            console.log(`⏸️  Strategy for ${position.symbol} on credential ${position.credentialId} is disabled - skipping TP/SL update`);
            continue;
          }

          // Find the LIVE exchange position for this symbol and side
          const livePosition = exchangePositions.find(pos => {
            const matchesSymbol = pos.symbol === position.symbol;
            const hasPosition = parseFloat(pos.positionAmt) !== 0;

            // In hedge mode, match position side
            if (pos.positionSide && pos.positionSide !== "BOTH") {
              return matchesSymbol && hasPosition && pos.positionSide === position.side;
            }

            // In one-way mode, match by position amount direction
            const isLong = parseFloat(pos.positionAmt) > 0;
            const matchesSide = (position.side === "LONG" && isLong) || (position.side === "SHORT" && !isLong);
            return matchesSymbol && hasPosition && matchesSide;
          });

          if (!livePosition) {
            console.warn(`⚠️  Position ${position.symbol} ${position.side} not found on exchange, skipping TP/SL update`);
            continue;
          }

          // Use LIVE entry price from exchange (source of truth)
          const liveEntryPrice = parseFloat(livePosition.entryPrice);
          const livePositionSize = Math.abs(parseFloat(livePosition.positionAmt));
          const side = position.side as "LONG" | "SHORT";

          const tpPercent = parseFloat(strategyConfig.takeProfitPercent);
          const slPercent = parseFloat(strategyConfig.stopLossPercent);

          console.log(`   Using TP/SL from credential ${this.credentialId}: TP=${tpPercent}%, SL=${slPercent}%`);

          // Calculate new TP/SL based on LIVE entry price from exchange
          let newTakeProfitPrice: number;
          let newStopLossPrice: number;

          if (side === "LONG") {
            newTakeProfitPrice = liveEntryPrice * (1 + tpPercent / 100);
            newStopLossPrice = liveEntryPrice * (1 - slPercent / 100);
          } else {
            newTakeProfitPrice = liveEntryPrice * (1 - tpPercent / 100);
            newStopLossPrice = liveEntryPrice * (1 + slPercent / 100);
          }

          // Check if entry price has changed (DCA updates) - this is the main trigger
          const dbEntryPrice = parseFloat(position.entryPrice);
          const entryPriceChange = Math.abs((liveEntryPrice - dbEntryPrice) / dbEntryPrice) * 100;

          // Check if TP/SL orders exist on exchange using cached order data
          const symbolOrders = allOpenOrdersBySymbol.get(position.symbol) || [];
          const positionOrders = symbolOrders.filter(order => {
            const isTpSlType =
              order.type === "TAKE_PROFIT" ||
              order.type === "STOP_MARKET" ||
              order.type === "STOP" ||
              (order.type === "LIMIT" && ((order as any).reduceOnly === true || (order.positionSide && order.positionSide !== "BOTH")));

            // In hedge mode, match position side
            if (order.positionSide && order.positionSide !== "BOTH") {
              return isTpSlType && order.positionSide === position.side;
            }

            return isTpSlType;
          });

          const existingTpOrders = positionOrders.filter(order =>
            order.type === "TAKE_PROFIT" ||
            (order.type === "LIMIT" && ((order as any).reduceOnly === true || (order.positionSide && order.positionSide !== "BOTH")))
          );
          const existingSlOrders = positionOrders.filter(order =>
            order.type === "STOP_MARKET" ||
            order.type === "STOP"
          );

          // Orders are correct if we have at least 1 TP and 1 SL (may have multiple for large positions)
          const hasOrders = existingTpOrders.length >= 1 && existingSlOrders.length >= 1;

          // Check if we're in cooldown for this position
          const positionKey = `${position.symbol}-${position.side}`;
          const placementRecord = this.tpSlPlacementTracker.get(positionKey);
          const isInCooldown = placementRecord && (Date.now() - placementRecord.lastAttempt < this.TPSL_COOLDOWN_MS);

          if (isInCooldown && hasOrders) {
            // Skip update if in cooldown and orders exist - prevent spam
            // (Orders may be multiple if position exceeds max order quantity)
            continue;
          }

          // Only update if:
          // 1. Entry price changed significantly (>1%) - indicates DCA happened
          // 2. Orders are missing - initial placement or reconciliation
          const shouldUpdate = entryPriceChange > 1.0 || !hasOrders;

          // Additional check: Skip if in cooldown even for missing orders (prevents rapid retries)
          if (shouldUpdate && isInCooldown) {
            const timeRemaining = Math.ceil((this.TPSL_COOLDOWN_MS - (Date.now() - placementRecord.lastAttempt)) / 1000);
            console.log(`⏸️  ${position.symbol} ${position.side} - TP/SL update needed but in cooldown (${timeRemaining}s remaining)`);
            continue;
          }

          if (shouldUpdate) {
            // CRITICAL: Check if position still has size on exchange
            if (livePositionSize === 0) {
              console.log(`⚠️  Position ${position.symbol} ${position.side} has 0 size on exchange, verifying close reason...`);

              // Check exchange order history to determine actual close reason
              const closeResult = await this.determineCloseReasonFromExchange(
                position.symbol,
                position.side as "LONG" | "SHORT",
                position.takeProfitOrderId,
                position.stopLossOrderId
              );

              // Convert position to PositionWithPnL for closing
              const currentPrice = closeResult.executionPrice ?? parseFloat(livePosition.markPrice);
              const entryPrice = liveEntryPrice;
              const positionSize = parseFloat(position.currentSize);

              // Calculate P&L from actual execution price
              let realizedPnl: number;
              if (position.side === "LONG") {
                realizedPnl = (currentPrice - entryPrice) * positionSize;
              } else {
                realizedPnl = (entryPrice - currentPrice) * positionSize;
              }

              const positionWithPnL: PositionWithPnL = {
                id: position.id,
                symbol: position.symbol,
                side: position.side as "LONG" | "SHORT",
                entryPrice: liveEntryPrice,
                currentPrice,
                currentSize: livePositionSize,
                totalCostUsd: parseFloat(position.totalCostUsd),
                leverage: position.leverage,
                marginType: position.marginType,
                takeProfitPrice: parseFloat(position.takeProfitPrice),
                stopLossPrice: parseFloat(position.stopLossPrice),
                takeProfitOrderId: position.takeProfitOrderId,
                stopLossOrderId: position.stopLossOrderId,
                unrealizedPnl: realizedPnl,
                unrealizedPnlPercent: 0,
                shouldTakeProfit: false,
                shouldStopLoss: false,
                status: position.status,
                createdAt: position.createdAt
              };
              // Map HUMAN_TRADE to MANUAL for closePositionWithReason
              const reason = closeResult.reason === "HUMAN_TRADE" ? "MANUAL" : closeResult.reason;
              await this.closePositionWithReason(positionWithPnL, reason);
              continue; // Skip TP/SL update for closed position
            }

            // Verify position size is above minimum (prevent ReduceOnly errors)
            const symbolInfo = await this.getSymbolInfo(position.symbol);
            const minQty = symbolInfo?.minQuantity ?? 0;
            if (livePositionSize < minQty) {
              console.log(`⚠️  Position ${position.symbol} ${position.side} size ${livePositionSize} below minimum ${minQty}, verifying close reason...`);

              // Check exchange order history to determine actual close reason
              const closeResult2 = await this.determineCloseReasonFromExchange(
                position.symbol,
                position.side as "LONG" | "SHORT",
                position.takeProfitOrderId,
                position.stopLossOrderId
              );

              // Convert position to PositionWithPnL for closing
              const currentPrice2 = closeResult2.executionPrice ?? parseFloat(livePosition.markPrice);
              const entryPrice2 = liveEntryPrice;
              const positionSize2 = parseFloat(position.currentSize);

              // Calculate P&L from actual execution price
              let realizedPnl2: number;
              if (position.side === "LONG") {
                realizedPnl2 = (currentPrice2 - entryPrice2) * positionSize2;
              } else {
                realizedPnl2 = (entryPrice2 - currentPrice2) * positionSize2;
              }

              const positionWithPnL: PositionWithPnL = {
                id: position.id,
                symbol: position.symbol,
                side: position.side as "LONG" | "SHORT",
                entryPrice: liveEntryPrice,
                currentPrice: currentPrice2,
                currentSize: livePositionSize,
                totalCostUsd: parseFloat(position.totalCostUsd),
                leverage: position.leverage,
                marginType: position.marginType,
                takeProfitPrice: parseFloat(position.takeProfitPrice),
                stopLossPrice: parseFloat(position.stopLossPrice),
                takeProfitOrderId: position.takeProfitOrderId,
                stopLossOrderId: position.stopLossOrderId,
                unrealizedPnl: realizedPnl2,
                unrealizedPnlPercent: 0,
                shouldTakeProfit: false,
                shouldStopLoss: false,
                status: position.status,
                createdAt: position.createdAt
              };
              // Map HUMAN_TRADE to MANUAL for closePositionWithReason
              const reason2 = closeResult2.reason === "HUMAN_TRADE" ? "MANUAL" : closeResult2.reason;
              await this.closePositionWithReason(positionWithPnL, reason2);
              continue;
            }

            if (entryPriceChange > 1.0) {
              console.log(`🔄 Updating TP/SL for ${position.symbol} ${position.side} - LIVE entry=$${liveEntryPrice.toFixed(4)} (DB entry=$${dbEntryPrice.toFixed(4)}), entry change: ${entryPriceChange.toFixed(2)}%`);
            } else {
              console.log(`🔄 Reconciling TP/SL for ${position.symbol} ${position.side} - has ${existingTpOrders.length} TP and ${existingSlOrders.length} SL orders (expected at least 1 each)`);
            }

            // Record placement attempt NOW to prevent concurrent updates
            this.tpSlPlacementTracker.set(positionKey, {
              lastAttempt: Date.now(),
              failureCount: 0
            });

            // Use new TP/SL manager - cleaner, more reliable
            const result = await this.tpSlManager!.ensurePositionHasTpSl(
              position.symbol,
              side,
              livePositionSize,
              liveEntryPrice,
              tpPercent,
              slPercent
            );

            // Update position in database with LIVE exchange data
            await storage.updatePosition(position.id, {
              entryPrice: liveEntryPrice.toString(),
              currentSize: livePositionSize.toString(),
              takeProfitPrice: newTakeProfitPrice.toString(),
              stopLossPrice: newStopLossPrice.toString(),
              takeProfitOrderId: result.takeProfitOrderIds.join(','),
              stopLossOrderId: result.stopLossOrderIds.join(','),
            });

            console.log(`✅ Updated TP/SL for ${position.symbol} ${position.side}`);

            // Cooldown already recorded before placement - no need to update again
          }
        } catch (error: any) {
          // Track failure for cooldown (increment failure count but keep the timestamp)
          const positionKey = `${position.symbol}-${position.side}`;
          const currentFailure = this.tpSlPlacementTracker.get(positionKey) || { lastAttempt: Date.now(), failureCount: 0 };
          this.tpSlPlacementTracker.set(positionKey, {
            lastAttempt: Date.now(),
            failureCount: currentFailure.failureCount + 1
          });

          // Position closed while we were processing - this is expected, don't log as error
          const errorMsg = error.message?.toLowerCase() || '';
          const isPositionGone = errorMsg.includes('no longer exists on exchange') ||
                                 errorMsg.includes('position no longer exists') ||
                                 errorMsg.includes('position does not exist');

          if (isPositionGone) {
            console.log(`ℹ️  ${position.symbol} position already closed, TP/SL not needed`);
            // Don't record failure for closed positions - clear from tracker
            this.tpSlPlacementTracker.delete(positionKey);
          } else {
            // Only log error if this is the first or infrequent failure
            if (currentFailure.failureCount === 0 || currentFailure.failureCount % 5 === 0) {
              console.error(`❌ Failed to update TP/SL for ${position.symbol} (attempt ${currentFailure.failureCount + 1}):`, error.message);
              errorLogger.logError("POSITION_MONITOR", `Error updating TP/SL for ${position.symbol}`, error.message, position.symbol, position.id, this.credentialId);
            }
          }
        }
      }
    } catch (error: any) {
      // Handle 418 IP ban
      if (error.message?.includes("418") || error.message?.includes("banned")) {
        console.error(`🚫 IP BANNED during TP/SL update: ${error.message}`);
        const match = error.message.match(/until (\d+)/);
        if (match) {
          this.bannedUntil = parseInt(match[1]);
          this.isBanned = true;
          console.log(`🛑 Stopping position monitor due to IP ban...`);
          this.stop();
        }
      }
      console.error("Error updating TP/SL orders:", error);
      errorLogger.logError("POSITION_MONITOR", "Error updating TP/SL orders", error.message, undefined, undefined, this.credentialId);
    }
  }

  /**
   * Update TP/SL orders for a specific symbol (called when user changes TP/SL settings)
   */
  async updateTpSlForSymbol(symbol: string): Promise<void> {
    if (!this.asterClient || !this.credentialId) {
      console.warn('⚠️  Aster client not initialized, skipping TP/SL update');
      return;
    }

    try {
      console.log(`🔄 Updating TP/SL orders for ${symbol}...`);

      // Get open positions for this symbol
      const openPositions = await storage.getOpenPositions(this.credentialId);
      const symbolPositions = openPositions.filter(p => p.symbol === symbol);

      if (symbolPositions.length === 0) {
        console.log(`   No open positions for ${symbol}`);
        return;
      }

      // Fetch LIVE positions from exchange
      const exchangePositions = await this.asterClient.getPositions();

      // Get strategy config for this symbol
      const strategyConfig = await storage.getAssetStrategyConfig(symbol, this.credentialId);
      if (!strategyConfig) {
        console.log(`   No strategy config found for ${symbol}`);
        return;
      }

      const tpPercent = parseFloat(strategyConfig.takeProfitPercent);
      const slPercent = parseFloat(strategyConfig.stopLossPercent);

      console.log(`   Using TP/SL settings from credential ${this.credentialId}: TP=${tpPercent}%, SL=${slPercent}%`);

      // Update each position for this symbol
      for (const position of symbolPositions) {
        // Find the LIVE exchange position
        const livePosition = exchangePositions.find(pos => {
          const matchesSymbol = pos.symbol === position.symbol;
          const hasPosition = parseFloat(pos.positionAmt) !== 0;

          if (pos.positionSide && pos.positionSide !== "BOTH") {
            return matchesSymbol && hasPosition && pos.positionSide === position.side;
          }

          const isLong = parseFloat(pos.positionAmt) > 0;
          const matchesSide = (position.side === "LONG" && isLong) || (position.side === "SHORT" && !isLong);
          return matchesSymbol && hasPosition && matchesSide;
        });

        if (!livePosition) {
          console.log(`   Position ${position.symbol} ${position.side} not found on exchange`);
          continue;
        }

        const liveEntryPrice = parseFloat(livePosition.entryPrice);
        const livePositionSize = Math.abs(parseFloat(livePosition.positionAmt));
        const side = position.side as "LONG" | "SHORT";

        // Calculate new TP/SL prices
        let takeProfitPrice: number;
        let stopLossPrice: number;

        if (side === "LONG") {
          takeProfitPrice = liveEntryPrice * (1 + tpPercent / 100);
          stopLossPrice = liveEntryPrice * (1 - slPercent / 100);
        } else {
          takeProfitPrice = liveEntryPrice * (1 - tpPercent / 100);
          stopLossPrice = liveEntryPrice * (1 + slPercent / 100);
        }

        console.log(`   ${position.symbol} ${position.side}: TP=${takeProfitPrice.toFixed(4)} (${tpPercent}%), SL=${stopLossPrice.toFixed(4)} (${slPercent}%)`);

        const positionKey = `${position.symbol}-${position.side}`;

        // Record placement attempt NOW to prevent concurrent updates
        this.tpSlPlacementTracker.set(positionKey, {
          lastAttempt: Date.now(),
          failureCount: 0
        });

        // Use new TP/SL manager
        const result = await this.tpSlManager!.ensurePositionHasTpSl(
          position.symbol,
          side,
          livePositionSize,
          liveEntryPrice,
          tpPercent,
          slPercent
        );

        // Update position in database
        await storage.updatePosition(position.id, {
          takeProfitPrice: takeProfitPrice.toString(),
          stopLossPrice: stopLossPrice.toString(),
          takeProfitOrderId: result.takeProfitOrderIds.join(','),
          stopLossOrderId: result.stopLossOrderIds.join(','),
        });

        console.log(`   ✅ Updated TP/SL orders for ${position.symbol} ${position.side}`);

        // Mirror TP/SL to Bybit
        if (bybitMirrorManager.isAnyEnabled()) {
          console.log(`[BybitMirror] Mirroring TP/SL update for ${position.symbol}`);
          bybitMirrorManager.mirrorTpSlOrders({
            asterPositionId: position.id,
            symbol: position.symbol,
            positionSide: side,
            quantity: livePositionSize,
            takeProfitPrice,
            stopLossPrice,
          }).catch(err => console.error('[BybitMirror] TP/SL mirror failed:', err.message));
        }
      }

      console.log(`✅ TP/SL update complete for ${symbol}`);
    } catch (error: any) {
      // Position closed while we were processing - this is expected
      if (error.message.includes("no longer exists on exchange")) {
        console.log(`ℹ️  ${symbol} position already closed, TP/SL not needed`);
      } else {
        console.error(`Error updating TP/SL for ${symbol}:`, error.message);
        errorLogger.logError("POSITION_MONITOR", `Error updating TP/SL for ${symbol}`, error.message, undefined, undefined, this.credentialId);
      }
    }
  }

  /**
   * Clean up orphaned orders (orders that don't belong to any open position)
   * Runs every 10 minutes to keep the exchange clean
   */
  private async cleanupOrphanedOrders(): Promise<void> {
    if (!this.asterClient) {
      return;
    }

    // Check if we're banned before making any API calls
    if (this.isBanned && Date.now() < this.bannedUntil) {
      const remainingTime = Math.ceil((this.bannedUntil - Date.now()) / 1000);
      console.warn(`⏸️  Skipping orphaned order cleanup - IP banned for ${remainingTime} more seconds`);
      return;
    }

    try {
      // Get all open positions from database
      const openPositions = await storage.getOpenPositions(this.credentialId!);

      if (openPositions.length === 0) {
        // No open positions, so cancel ALL TP/SL orders
        console.log('🧹 No open positions - checking for orphaned orders to clean up...');

        // Get unique symbols from recent positions to check
        const recentPositions = await storage.getPositions(this.credentialId!, false);
        const symbolsToCheck = new Set(recentPositions.map(p => p.symbol));

        let totalCanceled = 0;
        for (const symbol of symbolsToCheck) {
          try {
            const client = this.asterClient;
            if (!client) continue;
            const orders = await client!.getOpenOrders(symbol);
            const tpSlOrders = orders.filter(order =>
              order.type === "TAKE_PROFIT" ||
              order.type === "STOP_MARKET" ||
              order.type === "STOP" ||
              (order.type === "LIMIT" && ((order as any).reduceOnly === true || (order.positionSide && order.positionSide !== "BOTH")))
            );

            for (const order of tpSlOrders) {
              try {
                await client!.cancelOrder({ symbol, orderId: order.orderId });
                console.log(`   ✅ Canceled orphaned order: ${symbol} ${order.type} #${order.orderId}`);
                totalCanceled++;
              } catch (error: any) {
                console.warn(`   ⚠️  Failed to cancel order #${order.orderId}: ${error.message}`);
              }
            }
          } catch (error: any) {
            console.error(`   ❌ Failed to get orders for ${symbol}: ${error.message}`);
          }
        }

        if (totalCanceled > 0) {
          console.log(`🧹 Cleanup complete: canceled ${totalCanceled} orphaned order(s)`);
        }
        return;
      }

      // Collect all valid order IDs from open positions
      const validOrderIds = new Set<string>();
      for (const pos of openPositions) {
        if (pos.takeProfitOrderId && pos.takeProfitOrderId !== null) validOrderIds.add(pos.takeProfitOrderId!);
        if (pos.stopLossOrderId && pos.stopLossOrderId !== null) validOrderIds.add(pos.stopLossOrderId!);
      }

      // Get unique symbols from open positions AND recently closed positions
      // (to catch orphaned orders from recently closed positions)
      const symbols = new Set(openPositions.map(p => p.symbol));
      const recentPositions = await storage.getPositions(this.credentialId!, false);
      const recentlyClosed = recentPositions.filter(p => p.status === "CLOSED");
      for (const pos of recentlyClosed) {
        symbols.add(pos.symbol);
      }

      let totalCanceled = 0;
      for (const symbol of symbols) {
        try {
          const client = this.asterClient;
          if (!client) continue;
          const orders = await client!.getOpenOrders(symbol);

          // Filter for TP/SL type orders
          const tpSlOrders = orders.filter(order =>
            order.type === "TAKE_PROFIT" ||
            order.type === "STOP_MARKET" ||
            order.type === "STOP" ||
            (order.type === "LIMIT" && ((order as any).reduceOnly === true || (order.positionSide && order.positionSide !== "BOTH")))
          );

          // Cancel orders that aren't in our valid set
          for (const order of tpSlOrders) {
            const orderIdStr = order.orderId.toString();
            if (!validOrderIds.has(orderIdStr)) {
              try {
                await client!.cancelOrder({ symbol, orderId: order.orderId });
                console.log(`🧹 Canceled orphaned order: ${symbol} ${order.type} #${order.orderId}`);
                totalCanceled++;
              } catch (error: any) {
                // Silently ignore "Unknown order sent" errors (order already gone)
                if (!error.message?.includes("Unknown order sent")) {
                  console.warn(`⚠️  Failed to cancel orphaned order #${order.orderId}: ${error.message}`);
                }
              }
            }
          }
        } catch (error: any) {
          console.error(`❌ Failed to cleanup orders for ${symbol}: ${error.message}`);
        }
      }

      if (totalCanceled > 0) {
        console.log(`✅ Orphaned order cleanup: canceled ${totalCanceled} order(s)`);
      }
    } catch (error: any) {
      // Handle 418 IP ban
      if (error.message?.includes("418") || error.message?.includes("banned")) {
        console.error(`🚫 IP BANNED during orphaned order cleanup: ${error.message}`);
        const match = error.message.match(/until (\d+)/);
        if (match) {
          this.bannedUntil = parseInt(match[1]);
          this.isBanned = true;
          console.log(`🛑 Stopping position monitor due to IP ban...`);
          this.stop();
        }
      }
      console.error("Error cleaning up orphaned orders:", error.message);
    }
  }

  /**
   * Get symbol info (minimum quantity, etc.)
   */
  private async getSymbolInfo(symbol: string): Promise<{ minQuantity: number } | null> {
    try {
      const minQuantity = this.orderExecutor!.getMinQuantity(symbol);
      return { minQuantity };
    } catch (error: any) {
      console.error(`Error getting symbol info for ${symbol}:`, error.message);
      return null;
    }
  }
}

