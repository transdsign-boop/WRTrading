import { BybitClient } from "../bybit-client";
import { DbStorage } from "../db-storage";
import type { ApiCredential, Position } from "@shared/schema";
import { errorLogger } from "../error-logger";

export interface ComplianceCheckResult {
  allowed: boolean;
  reason?: string;
  checks: {
    dailyDrawdown: { passed: boolean; current: number; limit: number };
    maxDrawdown: { passed: boolean; current: number; limit: number };
    riskPerTrade: { passed: boolean; riskPercent: number; limit: number };
    marginExposure: { passed: boolean; current: number; limit: number };
    notionalExposure: { passed: boolean; current: number; limit: number };
    dcaCount: { passed: boolean; current: number; limit: number };
  };
}

export interface DrawdownStatus {
  dailyDrawdownPercent: number;
  maxDrawdownPercent: number;
  dailyDrawdownLimit: number;
  maxDrawdownLimit: number;
  currentEquity: number;
  startOfDayEquity: number;
  peakEquity: number;
  marginUsedPercent: number;
  notionalMultiple: number;
  isWarning: boolean;
  isCritical: boolean;
  status: "safe" | "warning" | "critical";
}

export class HyroRiskGuard {
  private client: BybitClient;
  private storage: DbStorage;
  private credentialId: string;
  private credential: ApiCredential | null = null;

  constructor(client: BybitClient, storage: DbStorage, credentialId: string) {
    this.client = client;
    this.storage = storage;
    this.credentialId = credentialId;
  }

  private async getCredential(): Promise<ApiCredential> {
    if (!this.credential) {
      const cred = await this.storage.getApiCredential(this.credentialId);
      if (!cred) throw new Error(`Credential ${this.credentialId} not found`);
      this.credential = cred;
    }
    return this.credential;
  }

  private getTodayDate(): string {
    return new Date().toISOString().split("T")[0];
  }

  /**
   * Pre-trade compliance check. Call before every order placement.
   */
  async canOpenPosition(
    symbol: string,
    side: string,
    sizeUsd: number,
    leverage: number,
    slPercent: number,
    existingDcaCount: number = 0
  ): Promise<ComplianceCheckResult> {
    const credential = await this.getCredential();
    const dailyDrawdownLimit = parseFloat(credential.dailyDrawdownLimit || "5");
    const maxDrawdownLimit = parseFloat(credential.maxDrawdownLimit || "10");
    const maxRiskPerTrade = parseFloat(credential.maxRiskPerTrade || "3");
    const maxMarginPercent = parseFloat(credential.maxMarginPercent || "25");
    const maxNotionalMultiple = parseFloat(credential.maxNotionalMultiple || "2");

    // Fetch current account state
    const accountInfo = await this.client.getAccountInfo();
    const equity = parseFloat(accountInfo.totalEquity);
    const totalMarginUsed = parseFloat(accountInfo.totalInitialMargin || "0");

    // Get today's snapshot for daily drawdown
    const todaySnapshot = await this.storage.getDailyEquitySnapshot(this.credentialId, this.getTodayDate());
    const startOfDayEquity = todaySnapshot ? parseFloat(todaySnapshot.startOfDayEquity) : equity;
    const peakEquity = todaySnapshot ? parseFloat(todaySnapshot.peakEquity) : equity;

    // Get max DCA count from strategy config
    const strategyConfig = await this.storage.getAssetStrategyConfig(symbol, this.credentialId);
    const maxDcaCount = strategyConfig?.maxDcaCount ?? 2;

    // Calculate potential loss from this trade at SL
    const notionalValue = sizeUsd * leverage;
    const marginRequired = sizeUsd;
    const potentialLossAtSl = notionalValue * (slPercent / 100);

    // Check 1: Daily drawdown headroom
    const currentDailyDrawdown = ((startOfDayEquity - equity) / startOfDayEquity) * 100;
    const dailyDrawdownAfterLoss = ((startOfDayEquity - (equity - potentialLossAtSl)) / startOfDayEquity) * 100;
    const dailyDrawdownPassed = dailyDrawdownAfterLoss < dailyDrawdownLimit;

    // Check 2: Max drawdown headroom
    const currentMaxDrawdown = ((peakEquity - equity) / peakEquity) * 100;
    const maxDrawdownAfterLoss = ((peakEquity - (equity - potentialLossAtSl)) / peakEquity) * 100;
    const maxDrawdownPassed = maxDrawdownAfterLoss < maxDrawdownLimit;

    // Check 3: Risk per trade (loss at SL as % of equity)
    const riskPercent = (potentialLossAtSl / equity) * 100;
    const riskPerTradePassed = riskPercent <= maxRiskPerTrade;

    // Check 4: Margin exposure
    const marginAfterTrade = totalMarginUsed + marginRequired;
    const marginPercent = (marginAfterTrade / equity) * 100;
    const marginPassed = marginPercent <= maxMarginPercent;

    // Check 5: Notional exposure
    const existingPositions = await this.storage.getOpenPositions(this.credentialId);
    const totalExistingNotional = existingPositions.reduce((sum, p) => {
      return sum + parseFloat(p.currentSize || "0") * parseFloat(p.entryPrice || "0");
    }, 0);
    const totalNotionalAfter = totalExistingNotional + notionalValue;
    const notionalMultiple = totalNotionalAfter / equity;
    const notionalPassed = notionalMultiple <= maxNotionalMultiple;

    // Check 6: DCA count
    const dcaPassed = existingDcaCount < maxDcaCount;

    const allPassed = dailyDrawdownPassed && maxDrawdownPassed && riskPerTradePassed && marginPassed && notionalPassed && dcaPassed;

    const result: ComplianceCheckResult = {
      allowed: allPassed,
      checks: {
        dailyDrawdown: { passed: dailyDrawdownPassed, current: currentDailyDrawdown, limit: dailyDrawdownLimit },
        maxDrawdown: { passed: maxDrawdownPassed, current: currentMaxDrawdown, limit: maxDrawdownLimit },
        riskPerTrade: { passed: riskPerTradePassed, riskPercent, limit: maxRiskPerTrade },
        marginExposure: { passed: marginPassed, current: marginPercent, limit: maxMarginPercent },
        notionalExposure: { passed: notionalPassed, current: notionalMultiple, limit: maxNotionalMultiple },
        dcaCount: { passed: dcaPassed, current: existingDcaCount, limit: maxDcaCount },
      },
    };

    if (!allPassed) {
      const failures = [];
      if (!dailyDrawdownPassed) failures.push(`daily drawdown would reach ${dailyDrawdownAfterLoss.toFixed(2)}% (limit: ${dailyDrawdownLimit}%)`);
      if (!maxDrawdownPassed) failures.push(`max drawdown would reach ${maxDrawdownAfterLoss.toFixed(2)}% (limit: ${maxDrawdownLimit}%)`);
      if (!riskPerTradePassed) failures.push(`risk per trade ${riskPercent.toFixed(2)}% exceeds ${maxRiskPerTrade}% limit`);
      if (!marginPassed) failures.push(`margin usage would reach ${marginPercent.toFixed(2)}% (limit: ${maxMarginPercent}%)`);
      if (!notionalPassed) failures.push(`notional exposure ${notionalMultiple.toFixed(2)}x exceeds ${maxNotionalMultiple}x limit`);
      if (!dcaPassed) failures.push(`DCA count ${existingDcaCount} reached max ${maxDcaCount}`);
      result.reason = `HyroTrader compliance blocked: ${failures.join("; ")}`;

      errorLogger.logWarning(
        "HYRO_COMPLIANCE",
        result.reason,
        { symbol, side, sizeUsd, leverage, slPercent },
        symbol,
        undefined,
        this.credentialId
      );
    }

    return result;
  }

  /**
   * Continuous drawdown monitoring. Call on interval (every 30s).
   */
  async checkDrawdownStatus(): Promise<DrawdownStatus> {
    const credential = await this.getCredential();
    const dailyDrawdownLimit = parseFloat(credential.dailyDrawdownLimit || "5");
    const maxDrawdownLimit = parseFloat(credential.maxDrawdownLimit || "10");
    const maxMarginPercent = parseFloat(credential.maxMarginPercent || "25");
    const maxNotionalMultiple = parseFloat(credential.maxNotionalMultiple || "2");

    const accountInfo = await this.client.getAccountInfo();
    const equity = parseFloat(accountInfo.totalEquity);
    const totalMarginUsed = parseFloat(accountInfo.totalInitialMargin || "0");

    // Get today's snapshot
    const todaySnapshot = await this.storage.getDailyEquitySnapshot(this.credentialId, this.getTodayDate());
    const startOfDayEquity = todaySnapshot ? parseFloat(todaySnapshot.startOfDayEquity) : equity;
    const peakEquity = todaySnapshot ? parseFloat(todaySnapshot.peakEquity) : equity;

    // Update peak/lowest if needed
    if (todaySnapshot) {
      if (equity > peakEquity) {
        await this.storage.updatePeakEquity(this.credentialId, this.getTodayDate(), equity.toFixed(2));
      }
      if (equity < parseFloat(todaySnapshot.lowestEquity)) {
        await this.storage.updateLowestEquity(this.credentialId, this.getTodayDate(), equity.toFixed(2));
      }
    }

    const dailyDrawdownPercent = startOfDayEquity > 0
      ? ((startOfDayEquity - equity) / startOfDayEquity) * 100
      : 0;
    const maxDrawdownPercent = peakEquity > 0
      ? ((peakEquity - equity) / peakEquity) * 100
      : 0;

    // Calculate notional exposure
    const existingPositions = await this.storage.getOpenPositions(this.credentialId);
    const totalNotional = existingPositions.reduce((sum, p) => {
      return sum + parseFloat(p.currentSize || "0") * parseFloat(p.entryPrice || "0");
    }, 0);
    const notionalMultiple = equity > 0 ? totalNotional / equity : 0;
    const marginUsedPercent = equity > 0 ? (totalMarginUsed / equity) * 100 : 0;

    // Warning at 80% of limit, critical at 95%
    const dailyWarning = dailyDrawdownPercent >= dailyDrawdownLimit * 0.8;
    const dailyCritical = dailyDrawdownPercent >= dailyDrawdownLimit * 0.95;
    const maxWarning = maxDrawdownPercent >= maxDrawdownLimit * 0.8;
    const maxCritical = maxDrawdownPercent >= maxDrawdownLimit * 0.95;

    const isWarning = dailyWarning || maxWarning;
    const isCritical = dailyCritical || maxCritical;

    let status: "safe" | "warning" | "critical" = "safe";
    if (isCritical) status = "critical";
    else if (isWarning) status = "warning";

    if (isCritical) {
      errorLogger.logError(
        "HYRO_DRAWDOWN_CRITICAL",
        `Critical drawdown level reached! Daily: ${dailyDrawdownPercent.toFixed(2)}%/${dailyDrawdownLimit}%, Max: ${maxDrawdownPercent.toFixed(2)}%/${maxDrawdownLimit}%`,
        { equity, startOfDayEquity, peakEquity },
        undefined,
        undefined,
        this.credentialId
      );
    }

    return {
      dailyDrawdownPercent: Math.max(0, dailyDrawdownPercent),
      maxDrawdownPercent: Math.max(0, maxDrawdownPercent),
      dailyDrawdownLimit,
      maxDrawdownLimit,
      currentEquity: equity,
      startOfDayEquity,
      peakEquity,
      marginUsedPercent,
      notionalMultiple,
      isWarning,
      isCritical,
      status,
    };
  }

  /**
   * Safety net: ensure all open positions have SL set.
   */
  async ensureSlCompliance(): Promise<void> {
    const openPositions = await this.storage.getOpenPositions(this.credentialId);

    for (const pos of openPositions) {
      if (!pos.stopLossPrice || parseFloat(pos.stopLossPrice) === 0) {
        errorLogger.logWarning(
          "HYRO_SL_MISSING",
          `Position ${pos.symbol} ${pos.side} has no stop loss set`,
          { positionId: pos.id, symbol: pos.symbol },
          pos.symbol,
          pos.id,
          this.credentialId
        );
      }
    }
  }

  /**
   * Record start-of-day equity snapshot.
   * Called on engine start or first trade of the day.
   */
  async recordDailySnapshot(): Promise<void> {
    const today = this.getTodayDate();
    const existing = await this.storage.getDailyEquitySnapshot(this.credentialId, today);

    if (existing) return; // Already recorded today

    try {
      const accountInfo = await this.client.getAccountInfo();
      const equity = parseFloat(accountInfo.totalEquity);

      await this.storage.saveDailyEquitySnapshot({
        credentialId: this.credentialId,
        date: today,
        startOfDayEquity: equity.toFixed(2),
        peakEquity: equity.toFixed(2),
        lowestEquity: equity.toFixed(2),
      });

      console.log(`📊 HyroRiskGuard: Recorded start-of-day equity $${equity.toFixed(2)} for ${today}`);
    } catch (error: any) {
      errorLogger.logError(
        "HYRO_SNAPSHOT",
        `Failed to record daily equity snapshot: ${error.message}`,
        { credentialId: this.credentialId },
        undefined,
        undefined,
        this.credentialId
      );
    }
  }

  /**
   * Invalidate cached credential (e.g., after settings change).
   */
  refreshCredential(): void {
    this.credential = null;
  }
}
