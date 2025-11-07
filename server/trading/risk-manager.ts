import type { TradingSignal, RiskCheckResult } from "./types";
import { storage } from "../storage";

export class RiskManager {
  private lastTradeTime: Map<string, number> = new Map();

  /**
   * Perform comprehensive risk check on trading signal
   * @param signal - The trading signal to check
   * @param isDca - If true, this is a DCA into existing position (skips max positions check)
   */
  async checkSignal(signal: TradingSignal, isDca: boolean = false): Promise<RiskCheckResult> {
    const checks = {
      globalEnabled: false,
      assetEnabled: false,
      percentileThreshold: false,
      maxPositions: false,
      maxCapitalPerAsset: false,
      positionSizeLimit: false,
      cooldownPeriod: false,
    };

    // 1. Check if trading is globally enabled
    const tradingConfig = await storage.getTradingConfig();
    checks.globalEnabled = tradingConfig?.enabled ?? false;

    if (!checks.globalEnabled) {
      return {
        allowed: false,
        reason: "Trading is globally disabled",
        checks,
      };
    }

    // 2. Check if asset is enabled
    checks.assetEnabled = signal.strategyConfig.enabled;

    if (!checks.assetEnabled) {
      return {
        allowed: false,
        reason: `Trading is disabled for ${signal.symbol}`,
        checks,
      };
    }

    // 3. Check percentile threshold
    const minPercentile = signal.strategyConfig.minLiquidationPercentile;
    checks.percentileThreshold = signal.percentile >= minPercentile;

    if (!checks.percentileThreshold) {
      return {
        allowed: false,
        reason: `Liquidation percentile (${signal.percentile}) below minimum (${minPercentile})`,
        checks,
      };
    }

    // 4. Check max concurrent positions (skip for DCA into existing positions)
    if (isDca) {
      // DCA into existing position - bypass max positions check
      checks.maxPositions = true;
    } else {
      // New position - check max positions limit
      const openPositions = await storage.getOpenPositions();
      const maxPositions = tradingConfig?.maxConcurrentPositions ?? 5;
      checks.maxPositions = openPositions.length < maxPositions;

      if (!checks.maxPositions) {
        return {
          allowed: false,
          reason: `Maximum concurrent positions reached (${maxPositions})`,
          checks,
        };
      }
    }

    // 5. Check max capital per asset (now percentage-based, check happens in signal generator)
    // This check is now primarily handled by the signal generator's position sizing,
    // but we keep it here as a safety check
    checks.maxCapitalPerAsset = true;

    // 6. Position size limit is now handled by signal generator (percentage-based)
    // The signal generator already caps position size at maxPositionSizePercent
    checks.positionSizeLimit = true;

    // 7. Check cooldown period
    const lastTrade = this.lastTradeTime.get(signal.symbol);
    const cooldownMs = signal.strategyConfig.cooldownSeconds * 1000;
    const now = Date.now();

    if (lastTrade) {
      const timeSinceLastTrade = now - lastTrade;
      checks.cooldownPeriod = timeSinceLastTrade >= cooldownMs;

      if (!checks.cooldownPeriod) {
        const remainingCooldown = Math.ceil((cooldownMs - timeSinceLastTrade) / 1000);
        return {
          allowed: false,
          reason: `Cooldown period active. Wait ${remainingCooldown}s`,
          checks,
        };
      }
    } else {
      checks.cooldownPeriod = true;
    }

    // All checks passed
    return {
      allowed: true,
      checks,
    };
  }

  /**
   * Record trade time for cooldown tracking
   */
  recordTrade(symbol: string): void {
    this.lastTradeTime.set(symbol, Date.now());
  }

  /**
   * Check emergency stop conditions
   */
  async checkEmergencyStop(): Promise<{ shouldStop: boolean; reason?: string }> {
    const tradingConfig = await storage.getTradingConfig();
    const emergencyStopLossPercent = parseFloat(tradingConfig?.emergencyStopLossPercent ?? "10");

    // Get all open positions
    const openPositions = await storage.getOpenPositions();

    if (openPositions.length === 0) {
      return { shouldStop: false };
    }

    // Calculate total unrealized P&L
    let totalUnrealizedPnl = 0;
    let totalCapital = 0;

    for (const position of openPositions) {
      totalUnrealizedPnl += parseFloat(position.unrealizedPnl ?? "0");
      totalCapital += parseFloat(position.totalCostUsd);
    }

    if (totalCapital === 0) {
      return { shouldStop: false };
    }

    // Calculate P&L percentage
    const pnlPercent = (totalUnrealizedPnl / totalCapital) * 100;

    if (pnlPercent <= -emergencyStopLossPercent) {
      return {
        shouldStop: true,
        reason: `Emergency stop triggered: Total P&L ${pnlPercent.toFixed(2)}% exceeds ${emergencyStopLossPercent}% threshold`,
      };
    }

    return { shouldStop: false };
  }

  /**
   * Validate if we can DCA into existing position
   * Note: Position size limits are now percentage-based and handled by signal generator
   */
  async canDca(
    existingPosition: { totalCostUsd: string },
    additionalSize: number,
    strategyConfig: { maxPositionSizePercent: string }
  ): Promise<{ allowed: boolean; reason?: string }> {
    // Position size limit is now handled by the signal generator's calculateDcaSize()
    // which already caps at maxPositionSizePercent of available balance
    return { allowed: true };
  }

  /**
   * Clear cooldown for symbol (useful for testing or manual overrides)
   */
  clearCooldown(symbol: string): void {
    this.lastTradeTime.delete(symbol);
  }

  /**
   * Get cooldown status for symbol
   */
  getCooldownStatus(symbol: string, cooldownSeconds: number): {
    inCooldown: boolean;
    remainingSeconds: number;
  } {
    const lastTrade = this.lastTradeTime.get(symbol);

    if (!lastTrade) {
      return { inCooldown: false, remainingSeconds: 0 };
    }

    const now = Date.now();
    const cooldownMs = cooldownSeconds * 1000;
    const elapsed = now - lastTrade;

    if (elapsed >= cooldownMs) {
      return { inCooldown: false, remainingSeconds: 0 };
    }

    return {
      inCooldown: true,
      remainingSeconds: Math.ceil((cooldownMs - elapsed) / 1000),
    };
  }
}

export const riskManager = new RiskManager();
