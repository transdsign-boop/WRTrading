import type { LiquidationEvent, AssetStrategyConfig } from "@shared/schema";
import type { TradingSignal } from "./types";
import { storage } from "../storage";

export class SignalGenerator {
  private percentileCache: Map<string, { p50: number; timestamp: number }> = new Map();
  private readonly CACHE_TTL = 5 * 60 * 1000; // 5 minutes

  /**
   * Analyze liquidation event and generate trading signal
   *
   * IMPORTANT: Position sizing is based on TOTAL WALLET BALANCE (without unrealized PnL), not available balance.
   * This ensures consistent position sizes based on actual account size regardless of how many
   * positions are currently open or current PnL. All credentials use the same calculation.
   */
  async generateSignal(
    liquidation: LiquidationEvent,
    strategyConfig: AssetStrategyConfig,
    availableBalance: number,
    totalBalance: number,
    strategyMode: string = "counter",
    percentileData?: { p50: number }
  ): Promise<TradingSignal | null> {
    const symbol = liquidation.pair;
    const liquidationPrice = parseFloat(liquidation.price);
    const liquidationAmount = parseFloat(liquidation.amount);
    const liquidationSizeUsd = liquidationAmount * liquidationPrice;

    // Determine trading side based on strategy mode
    const tradingSide = this.determineTradingSide(liquidation.side, strategyMode);

    // Calculate percentile
    const percentile = await this.calculatePercentile(liquidationSizeUsd, percentileData);

    // Calculate position size using DCA strategy with total balance
    const positionSizeUsd = this.calculatePositionSize(
      liquidationSizeUsd,
      percentile,
      totalBalance,
      strategyConfig
    );

    if (positionSizeUsd <= 0) {
      return null;
    }

    // Calculate TP and SL prices
    const { takeProfitPrice, stopLossPrice } = this.calculateTpSlPrices(
      liquidationPrice,
      tradingSide,
      parseFloat(strategyConfig.takeProfitPercent),
      parseFloat(strategyConfig.stopLossPercent)
    );

    return {
      symbol,
      side: tradingSide,
      entryPrice: liquidationPrice,
      size: positionSizeUsd,
      leverage: strategyConfig.leverage,
      marginType: strategyConfig.marginType as "cross" | "isolated",
      takeProfitPrice,
      stopLossPrice,
      liquidationEvent: liquidation,
      strategyConfig,
      liquidationSizeUsd,
      percentile,
      timestamp: new Date(),
    };
  }

  /**
   * =========================================================================
   * Determine trading side based on liquidation and strategy mode
   * =========================================================================
   * The liquidation side stored in DB represents the POSITION TYPE that was liquidated:
   * - "long" = LONG position was liquidated (from SELL order)
   * - "short" = SHORT position was liquidated (from BUY order)
   *
   * Strategy modes:
   * - COUNTER (default): Trade in the same direction as liquidation
   *   - Short liquidated → we go SHORT
   *   - Long liquidated → we go LONG
   * - MOMENTUM: Trade in the opposite direction of liquidation
   *   - Short liquidated → we go LONG (momentum up)
   *   - Long liquidated → we go SHORT (momentum down)
   * =========================================================================
   */
  private determineTradingSide(liquidationSide: string, strategyMode: string = "counter"): "LONG" | "SHORT" {
    const normalizedSide = liquidationSide.toUpperCase();
    const isCounter = strategyMode === "counter";

    if (normalizedSide === "SHORT") {
      // Short position was liquidated
      return isCounter ? "SHORT" : "LONG"; // Counter: SHORT, Momentum: LONG
    } else {
      // Long position was liquidated
      return isCounter ? "LONG" : "SHORT"; // Counter: LONG, Momentum: SHORT
    }
  }

  /**
   * Calculate position size using DCA strategy
   * Larger liquidations = larger position sizes
   * Position sizes are based on % of total wallet balance (not available balance, not including PnL)
   */
  private calculatePositionSize(
    liquidationSizeUsd: number,
    percentile: number,
    totalBalance: number,
    config: AssetStrategyConfig
  ): number {
    const basePercent = parseFloat(config.basePositionSizePercent);
    const maxPercent = parseFloat(config.maxPositionSizePercent);
    const leverage = config.leverage || 1;

    // Calculate percentile-based multiplier
    // Percentile 50 = 1x, Percentile 90 = 1.8x, Percentile 99 = 2x
    const percentileMultiplier = Math.max(0.5, Math.min(2, percentile / 50));

    // Calculate position size as % of total wallet balance AFTER LEVERAGE
    // If wallet balance = $100, leverage = 10x, basePercent = 5%:
    // baseSize = $100 * 10 * 5% = $50 notional (uses $5 margin)
    const baseSize = (totalBalance * leverage * basePercent) / 100;
    const maxSize = (totalBalance * leverage * maxPercent) / 100;

    // Apply percentile multiplier only (DCA multiplier applied separately in calculateDcaSize)
    let positionSize = baseSize * percentileMultiplier;

    // Cap at max size
    positionSize = Math.min(positionSize, maxSize);

    // Ensure minimum $5 notional (Aster DEX requirement)
    const MIN_NOTIONAL = 5.0;
    positionSize = Math.max(MIN_NOTIONAL, positionSize);

    return positionSize;
  }

  /**
   * Calculate TP and SL prices based on entry and percentages
   */
  private calculateTpSlPrices(
    entryPrice: number,
    side: "LONG" | "SHORT",
    takeProfitPercent: number,
    stopLossPercent: number
  ): { takeProfitPrice: number; stopLossPrice: number } {
    if (side === "LONG") {
      // Long: TP above entry, SL below entry
      const takeProfitPrice = entryPrice * (1 + takeProfitPercent / 100);
      const stopLossPrice = entryPrice * (1 - stopLossPercent / 100);
      return { takeProfitPrice, stopLossPrice };
    } else {
      // Short: TP below entry, SL above entry
      const takeProfitPrice = entryPrice * (1 - takeProfitPercent / 100);
      const stopLossPrice = entryPrice * (1 + stopLossPercent / 100);
      return { takeProfitPrice, stopLossPrice };
    }
  }

  /**
   * Calculate percentile of liquidation size
   */
  private async calculatePercentile(
    liquidationSizeUsd: number,
    percentileData?: { p50: number }
  ): Promise<number> {
    // Fetch up to 200 recent liquidations for percentile calculation
    const recentLiquidations = await storage.getLiquidationEvents(200);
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
      if (values[i] < liquidationSizeUsd) {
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
   * Calculate DCA size for existing position
   */
  async calculateDcaSize(
    existingPosition: { totalCostUsd: string; currentSize: string },
    liquidationSizeUsd: number,
    percentile: number,
    availableBalance: number,
    config: AssetStrategyConfig,
    totalBalance: number
  ): Promise<number> {
    const currentTotalCost = parseFloat(existingPosition.totalCostUsd);
    const maxPercent = parseFloat(config.maxPositionSizePercent);
    const leverage = config.leverage || 1;

    // Validate inputs to prevent NaN calculations
    if (isNaN(currentTotalCost) || !isFinite(currentTotalCost)) {
      console.error(`Invalid totalCostUsd in position: ${existingPosition.totalCostUsd}`);
      return 0;
    }

    if (isNaN(maxPercent) || !isFinite(maxPercent) || maxPercent <= 0) {
      console.error(`Invalid maxPositionSizePercent in config: ${config.maxPositionSizePercent}`);
      return 0;
    }

    if (isNaN(totalBalance) || !isFinite(totalBalance) || totalBalance <= 0) {
      console.error(`Invalid totalBalance: ${totalBalance}`);
      return 0;
    }

    if (isNaN(leverage) || !isFinite(leverage) || leverage <= 0) {
      console.error(`Invalid leverage in config: ${config.leverage}`);
      return 0;
    }

    // FIXED: Use totalBalance (wallet balance without PnL) instead of availableBalance for max size calculation
    // This prevents positions from being blocked as available balance shrinks
    // If total wallet balance = $100, leverage = 10x, maxPercent = 20%:
    // maxSize = $100 * 10 * 20% = $200 notional (uses $20 margin)
    const maxSize = (totalBalance * leverage * maxPercent) / 100;

    // Calculate how much room we have left
    const remainingRoom = maxSize - currentTotalCost;

    if (remainingRoom <= 0) {
      return 0; // Already at max
    }

    // Calculate new position size using total balance for consistent sizing
    const baseSize = this.calculatePositionSize(liquidationSizeUsd, percentile, totalBalance, config);

    // Apply DCA multiplier for averaging down
    const dcaMultiplier = parseFloat(config.dcaMultiplier);
    const newSize = baseSize * dcaMultiplier;

    // Calculate final DCA size (minimum of new size or remaining room)
    const dcaSize = Math.min(newSize, remainingRoom);

    // Ensure DCA size meets minimum $5 notional requirement
    // If we can't add at least $5, skip DCA entirely
    const MIN_NOTIONAL = 5.0;
    if (dcaSize < MIN_NOTIONAL) {
      return 0; // Can't DCA with less than $5
    }

    return dcaSize;
  }
}

export const signalGenerator = new SignalGenerator();
