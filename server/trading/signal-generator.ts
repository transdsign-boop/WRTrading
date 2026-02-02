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
    percentileData?: { p50: number }
  ): Promise<TradingSignal | null> {
    const symbol = liquidation.pair;
    const liquidationPrice = parseFloat(liquidation.price);
    const liquidationAmount = parseFloat(liquidation.amount);
    const liquidationSizeUsd = liquidationAmount * liquidationPrice;

    // Determine trading side based on per-side strategy from asset config
    const tradingSide = this.determineTradingSide(liquidation.side, strategyConfig);

    // Calculate percentile based on all liquidations for this specific asset
    const percentile = await this.calculatePercentile(liquidationSizeUsd, percentileData, symbol);

    // Calculate position size using DCA strategy with total balance
    // Use per-side position size if configured, otherwise fall back to default
    const positionSizeUsd = this.calculatePositionSize(
      liquidationSizeUsd,
      percentile,
      totalBalance,
      strategyConfig,
      tradingSide
    );

    if (positionSizeUsd <= 0) {
      console.log(`⏭️  No signal for ${symbol}: position size = $0 (P${percentile} below tier threshold)`);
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
   * Determine trading side based on liquidation and per-side strategy
   * =========================================================================
   * The liquidation side stored in DB represents the POSITION TYPE that was liquidated:
   * - "long" = LONG position was liquidated (price was falling)
   * - "short" = SHORT position was liquidated (price was rising)
   *
   * Per-side strategy modes (from asset config):
   * - longLiquidationStrategy: what to do after LONG liquidation (price falling)
   *   - "reversal": go LONG (bet price bounces up)
   *   - "continuation": go SHORT (bet price keeps falling)
   * - shortLiquidationStrategy: what to do after SHORT liquidation (price rising)
   *   - "reversal": go SHORT (bet price reverses down)
   *   - "continuation": go LONG (bet price keeps rising)
   *
   * Default: "reversal" if not configured
   * =========================================================================
   */
  private determineTradingSide(
    liquidationSide: string,
    strategyConfig: AssetStrategyConfig
  ): "LONG" | "SHORT" {
    const normalizedSide = liquidationSide.toUpperCase();

    if (normalizedSide === "SHORT") {
      // Short position was liquidated (price was rising)
      // Use shortLiquidationStrategy from config, default to "reversal"
      const strategy = strategyConfig.shortLiquidationStrategy || "reversal";
      return strategy === "reversal" ? "SHORT" : "LONG";
    } else {
      // Long position was liquidated (price was falling)
      // Use longLiquidationStrategy from config, default to "reversal"
      const strategy = strategyConfig.longLiquidationStrategy || "reversal";
      return strategy === "reversal" ? "LONG" : "SHORT";
    }
  }

  /**
   * Calculate position size using 3-tier system based on liquidation percentile
   *
   * Tier System:
   * - Tier 1 (smallest liquidations): P20 → 1% position
   * - Tier 2 (medium liquidations): P60 → 3% position
   * - Tier 3 (largest liquidations): P95 → 5% position
   *
   * The highest qualifying tier is used (bigger liquidation = bigger position)
   *
   * Supports per-side position sizing overrides:
   * - longBasePositionSizePercent: override for LONG positions
   * - shortBasePositionSizePercent: override for SHORT positions
   */
  private calculatePositionSize(
    liquidationSizeUsd: number,
    percentile: number,
    totalBalance: number,
    config: AssetStrategyConfig,
    tradingSide: "LONG" | "SHORT"
  ): number {
    // Check for per-side override
    if (tradingSide === "LONG" && config.longBasePositionSizePercent) {
      const basePercent = parseFloat(config.longBasePositionSizePercent);
      const leverage = config.leverage || 1;
      const marginAmount = (totalBalance * basePercent) / 100;
      const notionalSize = marginAmount * leverage;
      return Math.max(5.0, notionalSize);
    }
    if (tradingSide === "SHORT" && config.shortBasePositionSizePercent) {
      const basePercent = parseFloat(config.shortBasePositionSizePercent);
      const leverage = config.leverage || 1;
      const marginAmount = (totalBalance * basePercent) / 100;
      const notionalSize = marginAmount * leverage;
      return Math.max(5.0, notionalSize);
    }

    // Use 3-tier system based on liquidation percentile

    // Get tier thresholds and sizes from config
    const tier1Percentile = config.tier1Percentile ?? 20;
    const tier1Size = parseFloat(config.tier1PositionSize ?? "1");
    const tier2Percentile = config.tier2Percentile ?? 60;
    const tier2Size = parseFloat(config.tier2PositionSize ?? "3");
    const tier3Percentile = config.tier3Percentile ?? 95;
    const tier3Size = parseFloat(config.tier3PositionSize ?? "5");

    // Determine which tier applies (highest qualifying tier wins)
    let basePercent: number;
    let tierUsed: number;

    if (percentile >= tier3Percentile) {
      basePercent = tier3Size;
      tierUsed = 3;
    } else if (percentile >= tier2Percentile) {
      basePercent = tier2Size;
      tierUsed = 2;
    } else if (percentile >= tier1Percentile) {
      basePercent = tier1Size;
      tierUsed = 1;
    } else {
      // Below tier 1 threshold - don't trade
      return 0;
    }

    const leverage = config.leverage || 1;

    // Simple calculation: position size = account balance * percentage
    // This gives margin amount, then multiply by leverage for notional
    const marginAmount = (totalBalance * basePercent) / 100;
    const notionalSize = marginAmount * leverage;

    console.log(`📊 Tier ${tierUsed} triggered: P${percentile} >= P${tierUsed === 3 ? tier3Percentile : tierUsed === 2 ? tier2Percentile : tier1Percentile} → ${basePercent}% position ($${notionalSize.toFixed(2)})`);

    // Ensure minimum $5 notional (Aster DEX requirement)
    const MIN_NOTIONAL = 5.0;
    return Math.max(MIN_NOTIONAL, notionalSize);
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
   * Calculate percentile of liquidation size for a specific asset
   * Uses ALL available liquidations for that asset
   */
  private async calculatePercentile(
    liquidationSizeUsd: number,
    percentileData?: { p50: number },
    symbol?: string
  ): Promise<number> {
    // Fetch ALL liquidations for this specific asset
    const allLiquidations = await storage.getLiquidationEvents();

    // Filter to only this asset's liquidations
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
      if (values[i] < liquidationSizeUsd) {
        position = i + 1;
      } else {
        break;
      }
    }

    // Calculate percentile (what % of values are below this one)
    const percentile = Math.round((position / values.length) * 100);

    console.log(`📈 ${symbol || 'ALL'}: $${liquidationSizeUsd.toFixed(2)} = P${percentile} (based on ${values.length} liquidations)`);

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
    totalBalance: number,
    tradingSide: "LONG" | "SHORT"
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
    const baseSize = this.calculatePositionSize(liquidationSizeUsd, percentile, totalBalance, config, tradingSide);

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
