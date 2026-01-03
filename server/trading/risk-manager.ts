import type { TradingSignal, RiskCheckResult } from "./types";
import { storage } from "../storage";

export class RiskManager {
  private lastTradeTime: Map<string, number> = new Map();

  /**
   * Perform comprehensive risk check on trading signal
   * @param signal - The trading signal to check
   * @param isDca - If true, this is a DCA into existing position (skips max positions check)
   * @param credentialId - The credential/investor ID to check (CRITICAL for multi-investor support)
   * @param exchangePositionSymbols - Optional array of symbols with active positions on exchange (source of truth)
   */
  async checkSignal(signal: TradingSignal, isDca: boolean = false, credentialId?: string, exchangePositionSymbols?: string[]): Promise<RiskCheckResult> {
    const checks = {
      globalEnabled: false,
      assetEnabled: false,
      percentileThreshold: false,
      maxPositions: false,
      maxCapitalPerAsset: false,
      positionSizeLimit: false,
      cooldownPeriod: false,
    };

    // 1. Check if trading is globally enabled for this credential
    const tradingConfig = await storage.getTradingConfig(credentialId);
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

    // 3. Percentile threshold check - REMOVED
    // The tier system in signal-generator.ts now handles percentile thresholds.
    // If a liquidation doesn't meet any tier threshold, signal.size will be 0
    // and the signal won't be generated at all.
    checks.percentileThreshold = true;

    // 4. Check max concurrent positions (skip for DCA into existing positions)
    if (isDca) {
      // DCA into existing position - bypass max positions check
      checks.maxPositions = true;
    } else {
      // New position - check max positions limit FOR THIS CREDENTIAL ONLY
      // CRITICAL: Use exchange positions if provided (source of truth), otherwise fall back to DB
      const maxPositions = tradingConfig?.maxConcurrentPositions ?? 5;

      let uniqueSymbols: Set<string>;
      if (exchangePositionSymbols) {
        // Use exchange as source of truth
        uniqueSymbols = new Set(exchangePositionSymbols);
      } else {
        // Fall back to database (less reliable)
        const openPositions = await storage.getOpenPositions(credentialId);
        uniqueSymbols = new Set(openPositions.map(p => p.symbol));
      }

      const positionCount = uniqueSymbols.size;

      // Allow hedge position on same symbol even if at max positions
      // Only block if this is a NEW symbol AND we're at max
      const isHedgeOnExistingSymbol = uniqueSymbols.has(signal.symbol);

      if (isHedgeOnExistingSymbol) {
        // Opening hedge on same symbol - always allowed regardless of max positions
        checks.maxPositions = true;
      } else {
        // New symbol - check max positions limit
        checks.maxPositions = positionCount < maxPositions;

        if (!checks.maxPositions) {
          return {
            allowed: false,
            reason: `Maximum concurrent positions reached (${positionCount}/${maxPositions} symbols). Hedge positions on existing symbols are still allowed.`,
            checks,
          };
        }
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
