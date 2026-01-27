import type { LiquidationEvent } from "@shared/schema";
import { signalGenerator } from "./signal-generator";
import { riskManager } from "./risk-manager";
import { PositionManager } from "./position-manager";
import { OrderExecutor } from "./order-executor";
import { PositionMonitor } from "./position-monitor";
import { storage } from "../storage";
import type { AsterClient } from "../aster-client";
import { errorLogger } from "../error-logger";
import { bybitMirrorManager } from "./bybit-mirror-manager";
import type WebSocket from "ws";

export class TradingEngine {
  private isRunning = false;
  private asterClient: AsterClient | null = null;
  private credentialId: string | null = null;

  // Per-engine instances to prevent cross-credential contamination
  private positionManager: PositionManager;
  private orderExecutor: OrderExecutor;
  public positionMonitor: PositionMonitor;

  // WebSocket user data stream for real-time updates
  private userDataStream: WebSocket | null = null;
  private userDataListenKey: string | null = null;
  private keepAliveInterval: NodeJS.Timeout | null = null;

  // CRITICAL: Prevent race conditions and duplicates
  private processingLocks: Map<string, Promise<void>> = new Map();
  private lastEntryTime: Map<string, number> = new Map();
  private processedSignals: Set<string> = new Set();
  private readonly MIN_ENTRY_SPACING_MS = 3000; // 3 seconds minimum between entries for same symbol

  // CRITICAL: Mutex for max position checks to prevent concurrent position openings
  private positionOpenMutex: Promise<void> = Promise.resolve();
  private positionOpenMutexRelease: (() => void) | null = null;

  constructor() {
    // Create per-engine instances to ensure complete isolation
    this.positionManager = new PositionManager();
    this.orderExecutor = new OrderExecutor();
    this.positionMonitor = new PositionMonitor();
  }

  /**
   * Initialize trading engine with Aster client and credential ID
   */
  async initialize(asterClient: AsterClient, credentialId: string): Promise<void> {
    this.asterClient = asterClient;
    this.credentialId = credentialId;

    // Initialize per-engine instances with this engine's credentials
    await this.orderExecutor.setAsterClient(asterClient, credentialId);
    this.positionMonitor.setAsterClient(asterClient, credentialId);
    this.positionManager.setCredentialId(credentialId);

    // Pass dependencies to position monitor
    this.positionMonitor.setDependencies(this.positionManager, this.orderExecutor);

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
    const config = await storage.getTradingConfig(this.credentialId!);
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
      errorLogger.logInfo("TRADING_ENGINE", "Initial database-exchange sync completed successfully", undefined, undefined, undefined, this.credentialId);
    } catch (error: any) {
      console.error("⚠️  Initial sync failed:", error.message);
      errorLogger.logError("SYNC", "Initial database-exchange sync failed", error.message, undefined, undefined, this.credentialId);
      // Continue anyway - position monitor will keep trying
    }

    // Try to start WebSocket user data stream for real-time updates
    // If not supported by exchange, fall back to polling mode
    let wsSupported = false;
    try {
      await this.startUserDataStream();
      wsSupported = true;
    } catch (error: any) {
      if (error.message?.includes("404")) {
        console.warn("⚠️  User data streams not supported by this exchange");
        console.warn("📊 Falling back to optimized polling mode (60-second intervals)");
      } else {
        console.error("⚠️  Failed to start user data stream:", error.message);
        errorLogger.logError("WEBSOCKET", "Failed to start user data stream", error.message, undefined, undefined, this.credentialId);
      }
    }

    // Start position monitor
    // If WebSocket is active: Very infrequent polling (5 min) - only for backup sync
    // If no WebSocket: Moderate polling (60s) - balanced to avoid IP bans
    const pollInterval = wsSupported ? 300000 : 60000;
    console.log(`🔍 Starting position monitor (interval: ${pollInterval / 1000}s)`);
    this.positionMonitor.start(pollInterval);
  }

  /**
   * Stop trading engine
   */
  stop(): void {
    this.isRunning = false;
    this.positionMonitor.stop();

    // Clean up WebSocket
    this.stopUserDataStream();

    console.log("🛑 Trading engine stopped");
  }

  /**
   * Sync database positions with exchange
   * Closes any positions in DB that no longer exist on exchange
   */
  async syncDatabaseWithExchange(): Promise<void> {
    if (!this.asterClient) {
      console.error("❌ Cannot sync: Aster client not initialized");
      errorLogger.logError("SYNC", "Cannot sync: Aster client not initialized", undefined, undefined, undefined, this.credentialId);
      return;
    }

    try {
      // Get all positions from exchange
      const exchangePositions = await this.asterClient.getPositions();

      // Get our open positions from database
      const dbPositions = await storage.getOpenPositions(this.credentialId!);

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
          console.log(`   ❌ Found orphaned: ${dbPos.symbol} ${dbPos.side}, verifying close reason...`);

          // Get final P&L from position
          const currentPrice = await this.orderExecutor.getCurrentPrice(dbPos.symbol);
          if (currentPrice) {
            // Determine actual close reason by checking exchange order history
            const closeReason = await this.positionMonitor.determineCloseReasonFromExchange(
              dbPos.symbol,
              dbPos.side as "LONG" | "SHORT",
              dbPos.takeProfitOrderId,
              dbPos.stopLossOrderId
            );

            const pnlData = this.positionManager.calculatePnL(dbPos, currentPrice);

            // Mark as closed with verified close reason
            await this.positionManager.closePosition(
              dbPos.id,
              closeReason,
              pnlData.unrealizedPnl
            );

            // Record closing trade for history
            const closeSide = dbPos.side === "LONG" ? "SELL" : "BUY";
            const positionSize = parseFloat(dbPos.currentSize);

            await storage.createTrade({
              positionId: dbPos.id,
              tradeType: closeReason,
              side: closeSide,
              symbol: dbPos.symbol,
              price: currentPrice.toString(),
              size: positionSize.toString(),
              costUsd: pnlData.unrealizedPnl.toString(), // Store actual PnL for closing trades
              leverage: null,
              asterOrderId: null,
              status: "executed" as const,
            }, this.credentialId!);

            // Mirror close to Bybit (non-blocking) - position closed on AsterDex via TP/SL
            if (bybitMirrorManager.isAnyEnabled()) {
              bybitMirrorManager.mirrorClose({
                asterPositionId: dbPos.id,
                symbol: dbPos.symbol,
                side: dbPos.side as "LONG" | "SHORT",
                reason: closeReason,
              }).catch(err => console.error('[BybitMirror] Close failed:', err.message));
            }

            console.log(`   ✅ Closed in DB - ${closeReason} - P&L: $${pnlData.unrealizedPnl.toFixed(2)}`);
            syncedCount++;
          }
        }
      }

      if (orphanedCount > 0) {
        console.log(`   🔄 Synced ${syncedCount}/${orphanedCount} orphaned positions`);
        errorLogger.logWarning("SYNC", `Synced ${syncedCount}/${orphanedCount} orphaned positions`, undefined, undefined, undefined, this.credentialId);
      } else {
        console.log(`   ✅ All ${dbPositions.length} positions in sync with exchange`);
      }
    } catch (error: any) {
      console.error("Error syncing with exchange:", error.message);
      errorLogger.logError("SYNC", "Error syncing database with exchange", error.message, undefined, undefined, this.credentialId);
      throw error;
    }
  }

  /**
   * Process liquidation event - main entry point
   * CRITICAL: Protected against race conditions and duplicates
   */
  async processLiquidation(liquidation: LiquidationEvent): Promise<void> {
    if (!this.isRunning) {
      return;
    }

    const symbol = liquidation.pair;

    // CRITICAL: Check if already processing this symbol - prevent race conditions
    if (this.processingLocks.has(symbol)) {
      console.log(`⏸️  Skipping ${symbol} - already processing another signal`);
      errorLogger.logWarning("RACE_CONDITION", `Prevented race condition: ${symbol} already being processed`, undefined, symbol, undefined, this.credentialId);
      return;
    }

    // CRITICAL: Deduplicate signals using liquidation ID
    const signalId = `${liquidation.id}-${liquidation.pair}-${liquidation.side}`;
    if (this.processedSignals.has(signalId)) {
      console.log(`⏸️  Skipping duplicate signal: ${signalId}`);
      return;
    }

    // CRITICAL: Enforce minimum spacing between entries for same symbol
    const lastEntry = this.lastEntryTime.get(symbol);
    if (lastEntry) {
      const timeSinceLastEntry = Date.now() - lastEntry;
      if (timeSinceLastEntry < this.MIN_ENTRY_SPACING_MS) {
        const waitTime = this.MIN_ENTRY_SPACING_MS - timeSinceLastEntry;
        console.log(`⏸️  Spacing enforcement: ${symbol} too soon (${timeSinceLastEntry}ms ago), need ${waitTime}ms more`);
        errorLogger.logInfo("SPACING", `Enforced entry spacing for ${symbol}: waiting ${waitTime}ms`, undefined, symbol, undefined, this.credentialId);
        return;
      }
    }

    // Mark signal as processed
    this.processedSignals.add(signalId);

    // Clean up old processed signals (keep only last 1000)
    if (this.processedSignals.size > 1000) {
      const signalsArray = Array.from(this.processedSignals);
      this.processedSignals = new Set(signalsArray.slice(-1000));
    }

    // Create processing lock for this symbol
    let releaseLock: () => void;
    const lockPromise = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    this.processingLocks.set(symbol, lockPromise);

    try {

      // 1. Get strategy config for this asset (CRITICAL: Use this engine's credential ID)
      const strategyConfig = await storage.getAssetStrategyConfig(symbol, this.credentialId!);

      if (!strategyConfig) {
        // No strategy configured for this asset, skip (silent - too many assets)
        return;
      }

      if (!strategyConfig.enabled) {
        // Asset not enabled for trading (silent - explicitly disabled)
        return;
      }

      // Log that we're processing this liquidation for a configured asset
      const liqUsd = parseFloat(liquidation.amount) * parseFloat(liquidation.price);
      console.log(`🔔 [${this.credentialId?.slice(0,8)}] Processing ${symbol}: $${liqUsd.toFixed(2)} (${liquidation.side})`);


      // 2. Get trading config
      const tradingConfig = await storage.getTradingConfig(this.credentialId!);

      // 3. Get available balance from account
      if (!this.asterClient) {
        console.error("❌ Aster client not initialized");
        errorLogger.logError("LIQUIDATION", "Cannot process liquidation: Aster client not initialized", undefined, symbol, undefined, this.credentialId);
        return;
      }

      const accountInfo = await this.asterClient.getAccountInfo();
      const availableBalance = parseFloat(accountInfo.availableBalance);
      const totalBalance = parseFloat(accountInfo.totalWalletBalance); // Use wallet balance without PnL for consistent position sizing

      if (availableBalance <= 0) {
        console.log(`❌ No available balance for trading`);
        return;
      }

      // 4. Generate trading signal with total balance for consistent position sizing
      const signal = await signalGenerator.generateSignal(
        liquidation,
        strategyConfig,
        availableBalance,
        totalBalance
      );

      if (!signal) {
        console.log(`⏭️  No signal generated for ${symbol}`);
        return;
      }

      console.log(
        `📊 Signal generated: ${signal.side} ${signal.symbol} @ $${signal.entryPrice} (size: $${signal.size}, percentile: ${signal.percentile})`
      );

      // 4.5. Check position direction mode - skip signals that don't match
      const positionDirectionMode = tradingConfig?.positionDirectionMode ?? "both";
      if (positionDirectionMode === "long_only" && signal.side === "SHORT") {
        console.log(`⏭️  Skipping SHORT signal for ${symbol} - Position direction is set to Long Only`);
        return;
      }
      if (positionDirectionMode === "short_only" && signal.side === "LONG") {
        console.log(`⏭️  Skipping LONG signal for ${symbol} - Position direction is set to Short Only`);
        return;
      }

      // 5. Check hedge mode and find existing position
      const hedgeModeEnabled = tradingConfig?.hedgeModeEnabled ?? false;

      let existingPosition;
      if (hedgeModeEnabled) {
        // Hedge mode: Look for position with matching symbol AND side
        existingPosition = await storage.getPositionBySymbolStatusAndSide(
          symbol,
          "OPEN",
          signal.side,
          this.credentialId!
        );
      } else {
        // Normal mode: Look for any position with matching symbol
        existingPosition = await storage.getPositionBySymbolAndStatus(
          symbol,
          "OPEN",
          this.credentialId!
        );

        // If found and direction conflicts, skip the signal
        if (existingPosition && existingPosition.side !== signal.side) {
          console.log(
            `⏭️  Skipping ${signal.side} signal for ${symbol} - conflicts with existing ${existingPosition.side} position (hedge mode disabled)`
          );
          return;
        }
      }

      // 3.5 CRITICAL: Verify against exchange to prevent phantom entries
      // Database might be out of sync, always check exchange as source of truth
      // IMPORTANT: Use this engine's asterClient to check the CORRECT exchange account
      if (this.asterClient) {
        const exchangePositions = await this.asterClient.getPositions();

        // Check if position actually exists on exchange for this symbol+side
        const exchangePos = exchangePositions.find(p => {
          const size = parseFloat(p.positionAmt);
          if (Math.abs(size) < 0.0001) return false;

          const exchangeSide = size > 0 ? "LONG" : "SHORT";
          return p.symbol === symbol && exchangeSide === signal.side;
        });

        if (exchangePos && !existingPosition) {
          console.log(
            `⚠️  CRITICAL: Position exists on exchange but not in DB! ${symbol} ${signal.side}`
          );
          console.log(
            `   Exchange: size=${Math.abs(parseFloat(exchangePos.positionAmt))}, entry=$${exchangePos.entryPrice}`
          );
          console.log(
            `   This would have been a phantom ENTRY causing wrong-side DCA!`
          );
          console.log(
            `   Skipping signal to prevent bad trade. Position monitor will sync DB.`
          );
          errorLogger.logError(
            "PHANTOM_ENTRY",
            "Position exists on exchange but not in DB - prevented phantom entry",
            `Exchange: size=${Math.abs(parseFloat(exchangePos.positionAmt))}, entry=$${exchangePos.entryPrice}`,
            symbol,
            undefined,
            this.credentialId
          );
          return;
        }

        if (!exchangePos && existingPosition) {
          console.log(
            `⚠️  Position exists in DB but not on exchange! ${symbol} ${signal.side}`
          );
          console.log(
            `   Database is stale. Position monitor will clean this up.`
          );
          console.log(
            `   Treating as new entry since exchange is source of truth.`
          );
          errorLogger.logWarning(
            "STALE_DB",
            "Position exists in DB but not on exchange - treating as new entry",
            `DB position will be cleaned up by position monitor`,
            symbol,
            existingPosition.id,
            this.credentialId
          );
          existingPosition = null;
        }
      }

      // 4. Run risk checks with GLOBAL LOCK for new positions to prevent race conditions
      // Pass isDca=true if we're adding to an existing position to skip max positions check
      // CRITICAL: Pass credentialId to ensure position limits are checked per investor
      const isDca = existingPosition != null; // Checks for both null and undefined

      // CRITICAL: For NEW positions, use mutex to serialize max position checks
      // This prevents multiple signals from all passing the check before any position is created
      if (!isDca) {
        // Acquire mutex - wait for any previous operation to complete
        const previousMutex = this.positionOpenMutex;
        let releaseLock: () => void = () => {};

        // Create new mutex BEFORE awaiting - this ensures atomicity
        this.positionOpenMutex = new Promise<void>((resolve) => {
          releaseLock = resolve;
        });

        // Now wait for previous operation
        await previousMutex;

        try {
          // CRITICAL: Get exchange positions for accurate count (source of truth)
          const exchangePositionsForRisk = await this.asterClient!.getPositions();
          const activeExchangeSymbols = exchangePositionsForRisk
            .filter(p => Math.abs(parseFloat(p.positionAmt)) >= 0.0001)
            .map(p => p.symbol);

          const riskCheck = await riskManager.checkSignal(signal, isDca, this.credentialId ?? undefined, activeExchangeSymbols);

          if (!riskCheck.allowed) {
            console.log(`❌ Risk check failed for ${symbol}: ${riskCheck.reason}`);
            releaseLock!();
            return;
          }

          console.log(`✅ Risk check passed for ${symbol} (NEW position ${new Set(activeExchangeSymbols).size}/${(await storage.getTradingConfig(this.credentialId!))?.maxConcurrentPositions ?? 5})`);

          // Check for entry delay
          const entryDelayMinutes = tradingConfig?.entryDelayMinutes || 0;
          if (entryDelayMinutes > 0) {
            console.log(`⏳ Waiting ${entryDelayMinutes} minute(s) before entry for ${symbol}`);
            await new Promise(resolve => setTimeout(resolve, entryDelayMinutes * 60 * 1000));
          }

          // Wait for 1-minute candle close (only in reversal mode, continuation enters immediately)
          // Determine the strategy mode for this specific liquidation side
          const liqSide = liquidation.side.toUpperCase();
          const perSideStrategy = liqSide === "SHORT"
            ? (strategyConfig.shortLiquidationStrategy || "reversal")
            : (strategyConfig.longLiquidationStrategy || "reversal");
          const isReversalMode = perSideStrategy === "reversal";

          if (isReversalMode) {
            const now = Date.now();
            const msUntilCandleClose = 60000 - (now % 60000);
            if (msUntilCandleClose > 1000) { // Only wait if more than 1 second until close
              console.log(`🕐 Waiting ${(msUntilCandleClose / 1000).toFixed(1)}s for candle close before entry for ${symbol}`);
              await new Promise(resolve => setTimeout(resolve, msUntilCandleClose));
            }

            // Re-check price after wait - cancel if price moved unfavorably more than 0.2%
            try {
              const currentPrice = await this.asterClient!.getMarkPrice(symbol);
              const originalPrice = parseFloat(signal.entryPrice);
              const priceChangePercent = ((currentPrice - originalPrice) / originalPrice) * 100;

              // For LONG: cancel if price moved UP >0.2% (paying more)
              // For SHORT: cancel if price moved DOWN >0.2% (selling lower)
              const isUnfavorable = signal.side === "LONG"
                ? priceChangePercent > 0.2
                : priceChangePercent < -0.2;

              if (isUnfavorable) {
                const direction = priceChangePercent > 0 ? "up" : "down";
                console.log(`❌ Entry cancelled for ${symbol}: price moved ${direction} ${Math.abs(priceChangePercent).toFixed(3)}% (${originalPrice} → ${currentPrice})`);
                errorLogger.logInfo("ENTRY_CANCELLED", `Entry cancelled after candle close: price moved ${direction} ${Math.abs(priceChangePercent).toFixed(3)}%`, undefined, symbol, undefined, this.credentialId);
                releaseLock!();
                return;
              }

              console.log(`✅ Candle closed, price check passed (${priceChangePercent >= 0 ? '+' : ''}${priceChangePercent.toFixed(3)}%), executing ${signal.side} entry for ${symbol}`);
            } catch (priceError: any) {
              console.error(`⚠️ Could not verify price after candle close for ${symbol}, proceeding anyway:`, priceError.message);
            }
          } else {
            console.log(`⚡ Momentum mode: Entering immediately without waiting for candle close`);
          }

          // FINAL CHECK: Re-verify max positions right before execution
          // CRITICAL: Use exchange as source of truth, not database
          const exchangePositions = await this.asterClient!.getPositions();
          const activeExchangePositions = exchangePositions.filter(p => {
            const size = parseFloat(p.positionAmt);
            return Math.abs(size) >= 0.0001;
          });
          const uniqueSymbols = new Set(activeExchangePositions.map(p => p.symbol));
          const currentPositionCount = uniqueSymbols.size;
          const maxPositions = tradingConfig?.maxConcurrentPositions ?? 5;

          // Allow hedge position on same symbol even if at max positions
          const isHedgeOnExistingSymbol = uniqueSymbols.has(symbol);

          if (currentPositionCount >= maxPositions && !isHedgeOnExistingSymbol) {
            console.log(`❌ Final check failed: Max positions reached (${currentPositionCount}/${maxPositions}), cancelling entry for ${symbol}`);
            releaseLock!();
            return;
          }

          // Open new position while still holding the lock
          await this.executeNewPosition(signal, totalBalance);

          // Only record cooldown for NEW positions, not DCA
          riskManager.recordTrade(symbol);

          // Release lock after position is created
          releaseLock!();
        } catch (error) {
          releaseLock!();
          throw error;
        }
      } else {
        // DCA - no global lock needed
        const riskCheck = await riskManager.checkSignal(signal, isDca, this.credentialId ?? undefined);

        if (!riskCheck.allowed) {
          console.log(`❌ Risk check failed for ${symbol}: ${riskCheck.reason}`);
          return;
        }

        console.log(`✅ Risk check passed for ${symbol} (DCA)`);

        // Check for entry delay
        const entryDelayMinutes = tradingConfig?.entryDelayMinutes || 0;
        if (entryDelayMinutes > 0) {
          console.log(`⏳ Waiting ${entryDelayMinutes} minute(s) before DCA entry for ${symbol}`);
          await new Promise(resolve => setTimeout(resolve, entryDelayMinutes * 60 * 1000));
        }

        // Wait for 1-minute candle close
        const nowDca = Date.now();
        const msUntilCandleCloseDca = 60000 - (nowDca % 60000);
        if (msUntilCandleCloseDca > 1000) { // Only wait if more than 1 second until close
          console.log(`🕐 Waiting ${(msUntilCandleCloseDca / 1000).toFixed(1)}s for candle close before DCA entry for ${symbol}`);
          await new Promise(resolve => setTimeout(resolve, msUntilCandleCloseDca));
        }

        // Re-check price after wait - cancel if price moved unfavorably more than 0.2%
        try {
          const currentPrice = await this.asterClient!.getMarkPrice(symbol);
          const originalPrice = parseFloat(signal.entryPrice);
          const priceChangePercent = ((currentPrice - originalPrice) / originalPrice) * 100;

          // For LONG: cancel if price moved UP >0.2% (paying more)
          // For SHORT: cancel if price moved DOWN >0.2% (selling lower)
          const isUnfavorable = signal.side === "LONG"
            ? priceChangePercent > 0.2
            : priceChangePercent < -0.2;

          if (isUnfavorable) {
            const direction = priceChangePercent > 0 ? "up" : "down";
            console.log(`❌ DCA entry cancelled for ${symbol}: price moved ${direction} ${Math.abs(priceChangePercent).toFixed(3)}% (${originalPrice} → ${currentPrice})`);
            errorLogger.logInfo("DCA_CANCELLED", `DCA entry cancelled after candle close: price moved ${direction} ${Math.abs(priceChangePercent).toFixed(3)}%`, undefined, symbol, undefined, this.credentialId);
            return;
          }

          console.log(`✅ Candle closed, price check passed (${priceChangePercent >= 0 ? '+' : ''}${priceChangePercent.toFixed(3)}%), executing ${signal.side} DCA entry for ${symbol}`);
        } catch (priceError: any) {
          console.error(`⚠️ Could not verify price after candle close for ${symbol}, proceeding anyway:`, priceError.message);
        }

        // DCA into existing position (same direction)
        await this.executeDca(existingPosition, signal, availableBalance, totalBalance);
      }

      // 5.5. CRITICAL: Force immediate sync with exchange after trade
      await this.positionMonitor.forceSyncWithExchange();
    } catch (error: any) {
      console.error("Error processing liquidation:", error);
      errorLogger.logError("LIQUIDATION", "Error processing liquidation", error.message, undefined, undefined, this.credentialId);
    } finally {
      // CRITICAL: Always release the processing lock
      releaseLock!();
      this.processingLocks.delete(symbol);
    }
  }

  /**
   * Execute new position
   */
  private async executeNewPosition(signal: any, asterAccountBalance?: number): Promise<void> {
    try {
      console.log(`🆕 Opening new position: ${signal.side} ${signal.symbol}`);

      // Execute order
      const orderResult = await this.orderExecutor.executeSignal(signal);

      if (!orderResult.success) {
        console.error(`Failed to execute order: ${orderResult.error}`);
        errorLogger.logError("ORDER_EXECUTION", "Failed to execute new position order", orderResult.error, signal.symbol, undefined, this.credentialId);
        return;
      }

      // Create position record
      const position = await this.positionManager.createPosition(
        signal,
        orderResult.orderId,
        orderResult.takeProfitOrderId,
        orderResult.stopLossOrderId
      );

      // Link entry trade to position (trade was created before position existed)
      if (orderResult.tradeId) {
        await storage.updateTrade(orderResult.tradeId, { positionId: position.id });
      }

      console.log(
        `✅ Position opened: ${position.id} - ${signal.symbol} ${signal.side} @ $${orderResult.executedPrice}`
      );
      errorLogger.logInfo("POSITION", `Position opened: ${signal.symbol} ${signal.side} @ $${orderResult.executedPrice}`, undefined, signal.symbol, position.id, this.credentialId);

      // Mirror to Bybit (non-blocking) - pass Aster balance for proportional sizing
      console.log(`[BybitMirror] Checking if enabled: ${bybitMirrorManager.isAnyEnabled()}`);
      if (bybitMirrorManager.isAnyEnabled()) {
        console.log(`[BybitMirror] Mirroring entry for ${signal.symbol} ${signal.side}`);
        bybitMirrorManager.mirrorEntry({
          asterPositionId: position.id,
          symbol: signal.symbol,
          side: signal.side,
          size: parseFloat(position.currentSize),
          entryPrice: orderResult.executedPrice ?? signal.entryPrice,
          leverage: signal.leverage,
          marginType: signal.marginType,
          takeProfitPrice: signal.takeProfitPrice,
          stopLossPrice: signal.stopLossPrice,
          asterAccountBalance,
        }).catch(err => console.error('[BybitMirror] Entry failed:', err.message));
      }

      // CRITICAL: Update entry time for spacing enforcement (new positions only, not DCA)
      this.lastEntryTime.set(signal.symbol, Date.now());
    } catch (error: any) {
      console.error("Error executing new position:", error);
      errorLogger.logError("ORDER_EXECUTION", "Error executing new position", error.message, signal?.symbol, undefined, this.credentialId);
    }
  }

  /**
   * Execute DCA into existing position
   */
  private async executeDca(existingPosition: any, signal: any, availableBalance: number, totalBalance: number): Promise<void> {
    try {
      // Calculate DCA size - use existing position's side for per-side position sizing
      // (should match signal.side since we only DCA when sides match)
      const dcaSize = await signalGenerator.calculateDcaSize(
        existingPosition,
        signal.liquidationSizeUsd,
        signal.percentile,
        availableBalance,
        signal.strategyConfig,
        totalBalance,
        existingPosition.side as "LONG" | "SHORT"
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

      // Validate DCA price - ensure we're averaging in at better prices than the LAST DCA (not avg entry)
      // This ensures each successive DCA is at a progressively better price
      const lastDcaPrice = existingPosition.lastDcaPrice
        ? parseFloat(existingPosition.lastDcaPrice)
        : parseFloat(existingPosition.entryPrice); // Fall back to entry price if no DCA yet
      const newEntryPrice = signal.entryPrice;

      if (existingPosition.side === "LONG") {
        // For LONG positions, only DCA if new price is LOWER than last DCA price
        if (newEntryPrice >= lastDcaPrice) {
          console.log(
            `⏭️  DCA blocked: price not improved for LONG (last DCA: $${lastDcaPrice.toFixed(4)}, new: $${newEntryPrice.toFixed(4)})`
          );
          return;
        }
      } else if (existingPosition.side === "SHORT") {
        // For SHORT positions, only DCA if new price is HIGHER than last DCA price
        if (newEntryPrice <= lastDcaPrice) {
          console.log(
            `⏭️  DCA blocked: price not improved for SHORT (last DCA: $${lastDcaPrice.toFixed(4)}, new: $${newEntryPrice.toFixed(4)})`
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
      const orderResult = await this.orderExecutor.executeSignal(
        dcaSignal,
        existingPosition.id
      );

      if (!orderResult.success) {
        console.error(`Failed to execute DCA: ${orderResult.error}`);
        errorLogger.logError("DCA_EXECUTION", "Failed to execute DCA order", orderResult.error, signal.symbol, existingPosition.id, this.credentialId);
        return;
      }

      // Update position with new size and entry
      await this.positionManager.addToPosition(
        existingPosition.id,
        dcaSize,
        orderResult.executedPrice ?? signal.entryPrice
      );

      console.log(
        `✅ DCA executed: ${signal.symbol} @ $${orderResult.executedPrice}`
      );
      errorLogger.logInfo("DCA", `DCA executed: ${signal.symbol} @ $${orderResult.executedPrice}`, `Size: $${dcaSize.toFixed(2)}`, signal.symbol, existingPosition.id, this.credentialId);

      // Mirror DCA to Bybit (non-blocking)
      if (bybitMirrorManager.isAnyEnabled()) {
        // Get updated position for new size and entry
        const updatedPosition = await storage.getPosition(existingPosition.id);
        if (updatedPosition) {
          console.log(`[BybitMirror] Mirroring DCA for ${signal.symbol} ${signal.side}`);
          const newAvgEntry = parseFloat(updatedPosition.entryPrice);

          // Calculate new TP/SL based on updated entry price
          const tpPercent = parseFloat(signal.strategyConfig.takeProfitPercent);
          const slPercent = parseFloat(signal.strategyConfig.stopLossPercent);
          const takeProfitPrice = signal.side === "LONG"
            ? newAvgEntry * (1 + tpPercent / 100)
            : newAvgEntry * (1 - tpPercent / 100);
          const stopLossPrice = signal.side === "LONG"
            ? newAvgEntry * (1 - slPercent / 100)
            : newAvgEntry * (1 + slPercent / 100);

          bybitMirrorManager.mirrorDca({
            asterPositionId: existingPosition.id,
            symbol: signal.symbol,
            side: signal.side,
            additionalSize: orderResult.executedSize ?? (dcaSize / (orderResult.executedPrice ?? signal.entryPrice)),
            dcaPrice: orderResult.executedPrice ?? signal.entryPrice,
            newTotalSize: parseFloat(updatedPosition.currentSize),
            newAvgEntry,
            leverage: existingPosition.leverage || signal.leverage,
            takeProfitPrice,
            stopLossPrice,
            asterAccountBalance: totalBalance,
          }).catch(err => console.error('[BybitMirror] DCA mirror failed:', err.message));
        }
      }
    } catch (error: any) {
      console.error("Error executing DCA:", error);
      errorLogger.logError("DCA_EXECUTION", "Error executing DCA", error.message, signal?.symbol, existingPosition?.id, this.credentialId);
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
    const config = await storage.getTradingConfig(this.credentialId!);
    const stats = await this.positionManager.getPositionStats();

    return {
      isRunning: this.isRunning,
      tradingEnabled: config?.enabled ?? false,
      openPositions: stats.totalOpenPositions,
      totalCapitalDeployed: stats.totalCapitalDeployed,
      positionMonitorStatus: this.positionMonitor.getStatus(),
    };
  }

  /**
   * Calculate percentile for a liquidation using ALL data for that asset
   */
  async calculateLiquidationPercentile(sizeUsd: number, symbol?: string): Promise<number> {
    // Fetch ALL liquidations
    const allLiquidations = await storage.getLiquidationEvents();

    // Filter to specific asset if provided
    const assetLiquidations = symbol
      ? allLiquidations.filter(l => l.pair === symbol)
      : allLiquidations;

    const values = assetLiquidations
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
   * Start WebSocket user data stream for real-time position/order updates
   * This prevents IP bans by avoiding REST API polling
   */
  private async startUserDataStream(): Promise<void> {
    if (!this.asterClient) {
      throw new Error("Aster client not initialized");
    }

    try {
      // Get listen key for user data stream
      console.log("🔑 Requesting user data stream listen key...");
      const { listenKey } = await this.asterClient.getUserDataStreamKey();
      this.userDataListenKey = listenKey;
      console.log(`✅ Received listen key: ${listenKey.substring(0, 8)}...`);

      // Create WebSocket connection
      console.log("🔌 Connecting to user data stream...");
      this.userDataStream = this.asterClient.createUserDataStream(
        listenKey,
        (data) => this.handleUserDataUpdate(data),
        (error) => {
          console.error("❌ User data stream error:", error);
          errorLogger.logError("WEBSOCKET", "User data stream error", error.message, undefined, undefined, this.credentialId ?? undefined);

          // Attempt to reconnect after 5 seconds
          setTimeout(() => {
            console.log("🔄 Attempting to reconnect user data stream...");
            this.startUserDataStream().catch(err => {
              console.error("Failed to reconnect:", err);
            });
          }, 5000);
        }
      );

      // Keep listen key alive (refresh every 30 minutes)
      this.keepAliveInterval = setInterval(async () => {
        if (this.userDataListenKey && this.asterClient) {
          try {
            await this.asterClient.keepAliveUserDataStream(this.userDataListenKey);
            console.log("💓 User data stream keep-alive sent");
          } catch (error: any) {
            console.error("⚠️  Failed to keep alive user data stream:", error.message);
          }
        }
      }, 30 * 60 * 1000); // Every 30 minutes

      console.log("✅ User data stream connected - real-time updates active!");
      console.log("📡 Listening for: ORDER_TRADE_UPDATE, ACCOUNT_UPDATE events");
    } catch (error: any) {
      console.error("❌ Failed to start user data stream:", error.message);
      throw error;
    }
  }

  /**
   * Stop WebSocket user data stream
   */
  private stopUserDataStream(): void {
    // Clear keep-alive interval
    if (this.keepAliveInterval) {
      clearInterval(this.keepAliveInterval);
      this.keepAliveInterval = null;
    }

    // Close WebSocket
    if (this.userDataStream) {
      this.userDataStream.close();
      this.userDataStream = null;
      console.log("🔌 User data stream disconnected");
    }

    this.userDataListenKey = null;
  }

  /**
   * Handle user data stream updates (ORDER_TRADE_UPDATE, ACCOUNT_UPDATE)
   */
  private async handleUserDataUpdate(data: any): Promise<void> {
    try {
      const eventType = data.e;

      if (eventType === "ORDER_TRADE_UPDATE") {
        // Order update event
        const order = data.o;
        console.log(`📬 ORDER UPDATE: ${order.s} ${order.S} ${order.o} - Status: ${order.X}`);

        // If order is filled, it might affect our positions
        if (order.X === "FILLED" || order.X === "PARTIALLY_FILLED") {
          // Trigger a quick reconciliation to update position data
          console.log("🔄 Order filled, triggering position reconciliation...");
          await this.positionMonitor.reconcileWithExchange();
        }
      } else if (eventType === "ACCOUNT_UPDATE") {
        // Account update event (balance changes, position updates)
        const accountData = data.a;
        console.log(`📬 ACCOUNT UPDATE: ${accountData.m} - ${accountData.B?.length || 0} balances, ${accountData.P?.length || 0} positions`);

        // Position updates
        if (accountData.P && accountData.P.length > 0) {
          for (const pos of accountData.P) {
            const symbol = pos.s;
            const positionAmt = parseFloat(pos.pa);
            const entryPrice = parseFloat(pos.ep);
            const side = positionAmt > 0 ? "LONG" : positionAmt < 0 ? "SHORT" : null;

            if (side && Math.abs(positionAmt) > 0.0001) {
              console.log(`  📊 Position: ${symbol} ${side} ${Math.abs(positionAmt)} @ $${entryPrice}`);
            } else if (Math.abs(positionAmt) < 0.0001) {
              // Position closed
              console.log(`  🔄 Position closed: ${symbol}`);
              // Trigger reconciliation to update database
              await this.positionMonitor.reconcileWithExchange();
            }
          }
        }
      } else {
        // Log unknown event types for debugging
        console.log(`📬 Unknown event type: ${eventType}`);
      }
    } catch (error: any) {
      console.error("Error handling user data update:", error);
      errorLogger.logError("WEBSOCKET", "Error handling user data update", error.message, undefined, undefined, this.credentialId ?? undefined);
    }
  }

  /**
   * Reconcile TP/SL orders for all positions under this engine's credential
   * Called by the global reconciliation process every minute
   */
  async reconcileTpSlOrders(): Promise<void> {
    if (!this.isRunning) {
      return;
    }
    await this.positionMonitor.reconcileTpSlOrders();
  }

}
