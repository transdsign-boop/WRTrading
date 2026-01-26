import { db } from "./db";
import {
  type ApiCredential,
  type InsertApiCredential,
  type LiquidationEvent,
  type InsertLiquidationEvent,
  type Trade,
  type InsertTrade,
  type Position,
  type InsertPosition,
  type TradingConfig,
  type InsertTradingConfig,
  type AssetStrategyConfig,
  type InsertAssetStrategyConfig,
  type ErrorLog,
  type InsertErrorLog,
  type BalanceSnapshot,
  type InsertBalanceSnapshot,
  type Investor,
  type InsertInvestor,
  type InvestorAllocation,
  type InsertInvestorAllocation,
  type SavedConfiguration,
  type InsertSavedConfiguration,
  type MomentumAnalysisCache,
  type InsertMomentumAnalysisCache,
  type IncomeHistory,
  type InsertIncomeHistory,
  type UserPreference,
  type BybitCredential,
  type InsertBybitCredential,
  type BybitMirrorConfig,
  type InsertBybitMirrorConfig,
  type BybitMirrorPosition,
  type InsertBybitMirrorPosition,
  type BybitMirrorLog,
  type InsertBybitMirrorLog,
  apiCredentials,
  liquidationEvents,
  trades,
  positions,
  tradingConfig,
  assetStrategyConfig,
  errorLogs,
  balanceSnapshots,
  investors,
  investorAllocations,
  savedConfigurations,
  momentumAnalysisCache,
  incomeHistory,
  userPreferences,
  bybitCredentials,
  bybitMirrorConfig,
  bybitMirrorPositions,
  bybitMirrorLogs,
} from "@shared/schema";
import { eq, desc, sql, and, gte, lte, inArray } from "drizzle-orm";
import type { IStorage } from "./storage";

export class DbStorage implements IStorage {
  // Helper to get the active credential ID
  private async getActiveCredentialId(): Promise<string | null> {
    const creds = await db.select().from(apiCredentials).where(eq(apiCredentials.isActive, true)).limit(1);
    return creds[0]?.id || null;
  }

  async getApiCredentials(): Promise<ApiCredential[]> {
    return db.select().from(apiCredentials).orderBy(desc(apiCredentials.createdAt));
  }

  async getApiCredential(id: string): Promise<ApiCredential | undefined> {
    const result = await db.select().from(apiCredentials).where(eq(apiCredentials.id, id)).limit(1);
    return result[0];
  }

  async createApiCredential(credential: InsertApiCredential): Promise<ApiCredential> {
    const result = await db.insert(apiCredentials).values(credential).returning();
    return result[0];
  }

  async updateApiCredential(id: string, credential: Partial<InsertApiCredential>): Promise<ApiCredential | undefined> {
    const result = await db.update(apiCredentials)
      .set(credential)
      .where(eq(apiCredentials.id, id))
      .returning();
    return result[0];
  }

  async deleteApiCredential(id: string): Promise<boolean> {
    const result = await db.delete(apiCredentials).where(eq(apiCredentials.id, id));
    return result.rowCount ? result.rowCount > 0 : false;
  }

  async getLiquidationEvents(limit?: number): Promise<LiquidationEvent[]> {
    const query = db.select().from(liquidationEvents).orderBy(desc(liquidationEvents.timestamp));

    if (limit) {
      return query.limit(limit);
    }

    return query;
  }

  async createLiquidationEvent(event: InsertLiquidationEvent): Promise<LiquidationEvent> {
    const result = await db.insert(liquidationEvents).values(event).onConflictDoNothing().returning();
    return result[0];
  }

  async getTrades(limit?: number, credentialId?: string): Promise<Trade[]> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) return [];

    const query = db.select().from(trades)
      .where(eq(trades.credentialId, targetCredentialId))
      .orderBy(desc(trades.executedAt));

    if (limit) {
      return query.limit(limit);
    }

    return query;
  }

  async createTrade(trade: InsertTrade, credentialId?: string): Promise<Trade> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) {
      throw new Error("No credential ID available");
    }
    const result = await db.insert(trades).values({ ...trade, credentialId: targetCredentialId }).returning();
    return result[0];
  }

  async updateTrade(id: string, trade: Partial<InsertTrade>): Promise<Trade | undefined> {
    const result = await db.update(trades)
      .set(trade)
      .where(eq(trades.id, id))
      .returning();
    return result[0];
  }

  async getPositions(credentialId?: string, openOnly?: boolean): Promise<Position[]> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) return [];

    const conditions = [eq(positions.credentialId, targetCredentialId)];
    if (openOnly) {
      conditions.push(eq(positions.status, "OPEN"));
    }

    return db.select().from(positions)
      .where(and(...conditions))
      .orderBy(desc(positions.createdAt));
  }

  async getPosition(id: string, credentialId?: string): Promise<Position | undefined> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) return undefined;

    const result = await db.select().from(positions)
      .where(and(eq(positions.id, id), eq(positions.credentialId, targetCredentialId)))
      .limit(1);
    return result[0];
  }

  async createPosition(position: InsertPosition, credentialId?: string): Promise<Position> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) {
      throw new Error("No credential ID available");
    }
    const result = await db.insert(positions).values({ ...position, credentialId: targetCredentialId }).returning();
    return result[0];
  }

  async updatePosition(id: string, position: Partial<InsertPosition>): Promise<Position | undefined> {
    if ('lastDcaPrice' in position) {
      console.log(`📝 DB updatePosition: id=${id.slice(0,8)}... lastDcaPrice=${position.lastDcaPrice}`);
    }
    const result = await db.update(positions)
      .set(position)
      .where(eq(positions.id, id))
      .returning();
    return result[0];
  }

  // Trading Config
  async getTradingConfig(credentialId?: string): Promise<TradingConfig | undefined> {
    // If credentialId provided, use it; otherwise get active credential's config
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) return undefined;

    const result = await db
      .select()
      .from(tradingConfig)
      .where(eq(tradingConfig.credentialId, targetCredentialId))
      .limit(1);
    return result[0];
  }

  async upsertTradingConfig(config: Partial<InsertTradingConfig>, credentialId?: string): Promise<TradingConfig> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) {
      throw new Error("No credential ID available");
    }

    const existing = await this.getTradingConfig(targetCredentialId);

    if (existing) {
      const result = await db
        .update(tradingConfig)
        .set({ ...config, updatedAt: sql`NOW()` })
        .where(eq(tradingConfig.id, existing.id))
        .returning();
      return result[0];
    }

    const result = await db
      .insert(tradingConfig)
      .values({ ...config, credentialId: targetCredentialId })
      .returning();
    return result[0];
  }

  async setInitialBalance(balance: number): Promise<void> {
    // TODO: Implement initial balance tracking
    console.log(`setInitialBalance called with ${balance} - not yet implemented`);
  }

  // Asset Strategy Config
  async getAssetStrategyConfigs(credentialId?: string): Promise<AssetStrategyConfig[]> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) return [];

    return db
      .select()
      .from(assetStrategyConfig)
      .where(eq(assetStrategyConfig.credentialId, targetCredentialId))
      .orderBy(assetStrategyConfig.symbol);
  }

  async getAssetStrategyConfig(symbol: string, credentialId?: string): Promise<AssetStrategyConfig | undefined> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) return undefined;

    const result = await db
      .select()
      .from(assetStrategyConfig)
      .where(and(
        eq(assetStrategyConfig.credentialId, targetCredentialId),
        eq(assetStrategyConfig.symbol, symbol)
      ))
      .limit(1);
    return result[0];
  }

  async getEnabledStrategyConfigs(credentialId?: string): Promise<AssetStrategyConfig[]> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) return [];

    return db
      .select()
      .from(assetStrategyConfig)
      .where(and(
        eq(assetStrategyConfig.credentialId, targetCredentialId),
        eq(assetStrategyConfig.enabled, true)
      ));
  }

  async upsertAssetStrategyConfig(config: InsertAssetStrategyConfig, credentialId?: string): Promise<AssetStrategyConfig> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) {
      throw new Error("No credential ID available");
    }

    // Check if config exists for this credential + symbol
    const existing = await this.getAssetStrategyConfig(config.symbol, targetCredentialId);

    if (existing) {
      // Update existing
      const result = await db
        .update(assetStrategyConfig)
        .set({ ...config, updatedAt: sql`NOW()` })
        .where(eq(assetStrategyConfig.id, existing.id))
        .returning();
      return result[0];
    }

    // Insert new
    const result = await db
      .insert(assetStrategyConfig)
      .values({ ...config, credentialId: targetCredentialId, updatedAt: sql`NOW()` })
      .returning();
    return result[0];
  }

  async updateAssetStrategyConfig(
    symbol: string,
    config: Partial<InsertAssetStrategyConfig>,
    credentialId?: string
  ): Promise<AssetStrategyConfig | undefined> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) return undefined;

    const result = await db
      .update(assetStrategyConfig)
      .set({ ...config, updatedAt: sql`NOW()` })
      .where(and(
        eq(assetStrategyConfig.credentialId, targetCredentialId),
        eq(assetStrategyConfig.symbol, symbol)
      ))
      .returning();
    return result[0];
  }

  // Enhanced Position methods
  async getPositionBySymbolAndStatus(symbol: string, status: string, credentialId?: string): Promise<Position | undefined> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) return undefined;

    const result = await db
      .select()
      .from(positions)
      .where(and(eq(positions.credentialId, targetCredentialId), eq(positions.symbol, symbol), eq(positions.status, status)))
      .limit(1);
    return result[0];
  }

  async getPositionBySymbolStatusAndSide(symbol: string, status: string, side: string, credentialId?: string): Promise<Position | undefined> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) return undefined;

    const result = await db
      .select()
      .from(positions)
      .where(and(eq(positions.credentialId, targetCredentialId), eq(positions.symbol, symbol), eq(positions.status, status), eq(positions.side, side)))
      .limit(1);
    return result[0];
  }

  async getOpenPositions(credentialId?: string): Promise<Position[]> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) return [];

    // Return ALL open positions (including imported ones) for display
    return db
      .select()
      .from(positions)
      .where(and(
        eq(positions.credentialId, targetCredentialId),
        eq(positions.status, "OPEN")
      ))
      .orderBy(desc(positions.createdAt));
  }

  async getClosedPositions(credentialId?: string, limit?: number): Promise<Position[]> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) return [];

    // Return all closed positions (both BOT_CREATED and IMPORTED)
    // Filter out positions that closed within 60 seconds (these are entry-only positions that got immediately closed)
    const query = db
      .select()
      .from(positions)
      .where(and(
        eq(positions.credentialId, targetCredentialId),
        eq(positions.status, "CLOSED"),
        sql`EXTRACT(EPOCH FROM (${positions.closedAt} - ${positions.createdAt})) > 60`
      ))
      .orderBy(desc(positions.closedAt));

    if (limit) {
      return query.limit(limit);
    }

    return query;
  }

  async closePosition(id: string, closeReason: string, realizedPnl: string): Promise<Position | undefined> {
    const result = await db
      .update(positions)
      .set({
        status: "CLOSED",
        closeReason,
        realizedPnl,
        closedAt: sql`NOW()`,
        updatedAt: sql`NOW()`,
      })
      .where(eq(positions.id, id))
      .returning();
    return result[0];
  }

  // Enhanced Trade methods
  async getTradesByPosition(positionId: string, credentialId?: string): Promise<Trade[]> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) return [];

    return db
      .select()
      .from(trades)
      .where(and(eq(trades.credentialId, targetCredentialId), eq(trades.positionId, positionId)))
      .orderBy(desc(trades.executedAt));
  }

  async getTradesByType(tradeType: string, limit?: number, credentialId?: string): Promise<Trade[]> {
    const targetCredentialId = credentialId || await this.getActiveCredentialId();
    if (!targetCredentialId) return [];

    const query = db
      .select()
      .from(trades)
      .where(and(eq(trades.credentialId, targetCredentialId), eq(trades.tradeType, tradeType)))
      .orderBy(desc(trades.executedAt));

    if (limit) {
      return query.limit(limit);
    }

    return query;
  }

  // Error Log methods
  async getErrorLogs(filter?: {
    level?: string;
    category?: string;
    symbol?: string;
    limit?: number;
    since?: Date;
  }): Promise<ErrorLog[]> {
    let query = db.select().from(errorLogs).orderBy(desc(errorLogs.timestamp));

    // Build filter conditions
    const conditions: any[] = [];
    if (filter?.level) {
      conditions.push(eq(errorLogs.level, filter.level));
    }
    if (filter?.category) {
      conditions.push(eq(errorLogs.category, filter.category));
    }
    if (filter?.symbol) {
      conditions.push(eq(errorLogs.symbol, filter.symbol));
    }
    if (filter?.since) {
      conditions.push(gte(errorLogs.timestamp, filter.since));
    }

    // Apply filters
    if (conditions.length > 0) {
      query = query.where(and(...conditions)) as any;
    }

    // Apply limit
    if (filter?.limit) {
      return query.limit(filter.limit);
    }

    return query;
  }

  async createErrorLog(log: InsertErrorLog): Promise<ErrorLog> {
    const result = await db.insert(errorLogs).values(log).returning();
    return result[0];
  }

  async clearErrorLogs(): Promise<void> {
    await db.delete(errorLogs);
  }

  async getErrorLogsCounts(): Promise<{ errors: number; warnings: number; info: number; total: number }> {
    const allLogs = await db.select().from(errorLogs);

    return {
      errors: allLogs.filter(l => l.level === "ERROR").length,
      warnings: allLogs.filter(l => l.level === "WARNING").length,
      info: allLogs.filter(l => l.level === "INFO").length,
      total: allLogs.length,
    };
  }

  // Balance Snapshots - for continuous PnL graphing
  async saveBalanceSnapshot(snapshot: InsertBalanceSnapshot): Promise<BalanceSnapshot> {
    const [result] = await db.insert(balanceSnapshots).values(snapshot).returning();
    return result;
  }

  async getBalanceSnapshots(credentialId: string, limit?: number): Promise<BalanceSnapshot[]> {
    const query = db
      .select()
      .from(balanceSnapshots)
      .where(eq(balanceSnapshots.credentialId, credentialId))
      .orderBy(desc(balanceSnapshots.timestamp));

    if (limit) {
      return query.limit(limit);
    }

    return query;
  }

  async getBalanceSnapshotsSince(credentialId: string, since: Date): Promise<BalanceSnapshot[]> {
    return db
      .select()
      .from(balanceSnapshots)
      .where(and(
        eq(balanceSnapshots.credentialId, credentialId),
        gte(balanceSnapshots.timestamp, since)
      ))
      .orderBy(balanceSnapshots.timestamp);
  }

  // === Investors ===
  async getInvestors(): Promise<Investor[]> {
    return await db.select().from(investors).orderBy(investors.name);
  }

  async getInvestor(id: string): Promise<Investor | undefined> {
    const results = await db.select().from(investors).where(eq(investors.id, id)).limit(1);
    return results[0];
  }

  async createInvestor(investor: InsertInvestor): Promise<Investor> {
    const [created] = await db.insert(investors).values(investor).returning();
    return created;
  }

  async updateInvestor(id: string, investor: Partial<InsertInvestor>): Promise<Investor | undefined> {
    const [updated] = await db
      .update(investors)
      .set({ ...investor, updatedAt: new Date() })
      .where(eq(investors.id, id))
      .returning();
    return updated;
  }

  async deleteInvestor(id: string): Promise<boolean> {
    const result = await db.delete(investors).where(eq(investors.id, id));
    return result.rowCount ? result.rowCount > 0 : false;
  }

  // === Investor Allocations ===
  async getInvestorAllocations(credentialId?: string, investorId?: string): Promise<InvestorAllocation[]> {
    let query = db.select().from(investorAllocations);

    if (credentialId) {
      query = query.where(eq(investorAllocations.credentialId, credentialId)) as any;
    }
    if (investorId) {
      query = query.where(eq(investorAllocations.investorId, investorId)) as any;
    }

    return await query.orderBy(investorAllocations.createdAt);
  }

  async getInvestorAllocation(id: string): Promise<InvestorAllocation | undefined> {
    const results = await db.select().from(investorAllocations).where(eq(investorAllocations.id, id)).limit(1);
    return results[0];
  }

  async createInvestorAllocation(allocation: InsertInvestorAllocation): Promise<InvestorAllocation> {
    const [created] = await db.insert(investorAllocations).values(allocation).returning();
    return created;
  }

  async updateInvestorAllocation(id: string, allocation: Partial<InsertInvestorAllocation>): Promise<InvestorAllocation | undefined> {
    const [updated] = await db
      .update(investorAllocations)
      .set({ ...allocation, updatedAt: new Date() })
      .where(eq(investorAllocations.id, id))
      .returning();
    return updated;
  }

  async deleteInvestorAllocation(id: string): Promise<boolean> {
    const result = await db.delete(investorAllocations).where(eq(investorAllocations.id, id));
    return result.rowCount ? result.rowCount > 0 : false;
  }

  // Saved Configurations
  async getSavedConfigurations(): Promise<SavedConfiguration[]> {
    return db.select().from(savedConfigurations).orderBy(desc(savedConfigurations.createdAt));
  }

  async getSavedConfiguration(id: string): Promise<SavedConfiguration | undefined> {
    const results = await db.select().from(savedConfigurations).where(eq(savedConfigurations.id, id)).limit(1);
    return results[0];
  }

  async createSavedConfiguration(config: InsertSavedConfiguration): Promise<SavedConfiguration> {
    const result = await db.insert(savedConfigurations).values(config).returning();
    return result[0];
  }

  async updateSavedConfiguration(id: string, config: Partial<InsertSavedConfiguration>): Promise<SavedConfiguration | undefined> {
    const result = await db.update(savedConfigurations)
      .set({ ...config, updatedAt: new Date() })
      .where(eq(savedConfigurations.id, id))
      .returning();
    return result[0];
  }

  async deleteSavedConfiguration(id: string): Promise<boolean> {
    const result = await db.delete(savedConfigurations).where(eq(savedConfigurations.id, id));
    return result.rowCount ? result.rowCount > 0 : false;
  }

  // Momentum Analysis Cache
  async getMomentumAnalysisCache(liquidationId: string): Promise<MomentumAnalysisCache | undefined> {
    const results = await db
      .select()
      .from(momentumAnalysisCache)
      .where(eq(momentumAnalysisCache.liquidationId, liquidationId))
      .limit(1);
    return results[0];
  }

  async getMomentumAnalysisCacheBatch(liquidationIds: string[]): Promise<Map<string, MomentumAnalysisCache>> {
    if (liquidationIds.length === 0) {
      return new Map();
    }

    const cacheMap = new Map<string, MomentumAnalysisCache>();

    // PostgreSQL has a limit on IN clause size, so batch the queries
    const BATCH_SIZE = 500;
    for (let i = 0; i < liquidationIds.length; i += BATCH_SIZE) {
      const batch = liquidationIds.slice(i, i + BATCH_SIZE);

      // Use inArray from drizzle-orm for proper SQL generation
      const results = await db
        .select()
        .from(momentumAnalysisCache)
        .where(inArray(momentumAnalysisCache.liquidationId, batch));

      for (const entry of results) {
        cacheMap.set(entry.liquidationId, entry);
      }
    }

    return cacheMap;
  }

  async getMomentumAnalysisCacheBySymbol(symbol: string): Promise<MomentumAnalysisCache[]> {
    return db
      .select()
      .from(momentumAnalysisCache)
      .where(eq(momentumAnalysisCache.symbol, symbol))
      .orderBy(desc(momentumAnalysisCache.liquidationTimestamp));
  }

  async getMomentumAnalysisCacheCount(symbol: string): Promise<number> {
    const result = await db
      .select({ count: sql<number>`count(*)` })
      .from(momentumAnalysisCache)
      .where(eq(momentumAnalysisCache.symbol, symbol));
    return result[0]?.count || 0;
  }

  async getAllCachedLiquidationIds(): Promise<Set<string>> {
    const results = await db
      .select({ liquidationId: momentumAnalysisCache.liquidationId })
      .from(momentumAnalysisCache);
    return new Set(results.map(r => r.liquidationId));
  }

  async createMomentumAnalysisCache(cache: InsertMomentumAnalysisCache): Promise<MomentumAnalysisCache> {
    // Use upsert to handle re-analysis of existing entries (e.g., when extending from 15min to 4hr window)
    const result = await db.insert(momentumAnalysisCache)
      .values(cache)
      .onConflictDoUpdate({
        target: momentumAnalysisCache.liquidationId,
        set: {
          maxPriceInWindow: cache.maxPriceInWindow,
          minPriceInWindow: cache.minPriceInWindow,
          maxChangePercent: cache.maxChangePercent,
          minChangePercent: cache.minChangePercent,
          candleChanges: cache.candleChanges,
          lookAheadMinutes: cache.lookAheadMinutes,
          analyzedAt: new Date(),
        }
      })
      .returning();
    return result[0];
  }

  // Income History
  async getIncomeHistory(credentialId: string, options?: { incomeType?: string; startTime?: Date; endTime?: Date; limit?: number }): Promise<IncomeHistory[]> {
    const conditions = [eq(incomeHistory.credentialId, credentialId)];

    if (options?.incomeType) {
      conditions.push(eq(incomeHistory.incomeType, options.incomeType));
    }
    if (options?.startTime) {
      conditions.push(gte(incomeHistory.timestamp, options.startTime));
    }
    if (options?.endTime) {
      conditions.push(lte(incomeHistory.timestamp, options.endTime));
    }

    let query = db
      .select()
      .from(incomeHistory)
      .where(and(...conditions))
      .orderBy(desc(incomeHistory.timestamp));

    if (options?.limit) {
      query = query.limit(options.limit) as typeof query;
    }

    return query;
  }

  async getIncomeHistoryByTranId(credentialId: string, tranId: string): Promise<IncomeHistory | undefined> {
    const results = await db
      .select()
      .from(incomeHistory)
      .where(and(
        eq(incomeHistory.credentialId, credentialId),
        eq(incomeHistory.tranId, tranId)
      ))
      .limit(1);
    return results[0];
  }

  async createIncomeHistory(income: InsertIncomeHistory): Promise<IncomeHistory> {
    const result = await db.insert(incomeHistory).values(income).returning();
    return result[0];
  }

  async getLatestIncomeTimestamp(credentialId: string): Promise<Date | null> {
    const results = await db
      .select({ timestamp: incomeHistory.timestamp })
      .from(incomeHistory)
      .where(eq(incomeHistory.credentialId, credentialId))
      .orderBy(desc(incomeHistory.timestamp))
      .limit(1);
    return results[0]?.timestamp || null;
  }

  // User Preferences (syncs across dev/published)
  async getUserPreference(key: string): Promise<string | null> {
    const result = await db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.key, key))
      .limit(1);
    return result[0]?.value || null;
  }

  async getUserPreferences(): Promise<Record<string, string>> {
    const results = await db.select().from(userPreferences);
    const prefs: Record<string, string> = {};
    for (const row of results) {
      prefs[row.key] = row.value;
    }
    return prefs;
  }

  async setUserPreference(key: string, value: string): Promise<UserPreference> {
    const result = await db
      .insert(userPreferences)
      .values({ key, value, updatedAt: sql`NOW()` })
      .onConflictDoUpdate({
        target: userPreferences.key,
        set: { value, updatedAt: sql`NOW()` },
      })
      .returning();
    return result[0];
  }

  async deleteUserPreference(key: string): Promise<boolean> {
    const result = await db
      .delete(userPreferences)
      .where(eq(userPreferences.key, key))
      .returning();
    return result.length > 0;
  }

  // === Bybit Credentials (supports multiple accounts) ===
  async getBybitCredentials(): Promise<BybitCredential[]> {
    return db.select().from(bybitCredentials).orderBy(desc(bybitCredentials.createdAt));
  }

  async getBybitCredential(id: string): Promise<BybitCredential | undefined> {
    const results = await db.select().from(bybitCredentials).where(eq(bybitCredentials.id, id)).limit(1);
    return results[0];
  }

  async createBybitCredential(credential: InsertBybitCredential): Promise<BybitCredential> {
    const [created] = await db.insert(bybitCredentials).values(credential).returning();
    // Also create default mirror config for this credential
    await db.insert(bybitMirrorConfig).values({
      bybitCredentialId: created.id,
      enabled: false,
      positionSizeMultiplier: "1.00",
      fixedSlPercent: "20.00",
    });
    return created;
  }

  async updateBybitCredential(id: string, credential: Partial<InsertBybitCredential>): Promise<BybitCredential | undefined> {
    const [updated] = await db
      .update(bybitCredentials)
      .set(credential)
      .where(eq(bybitCredentials.id, id))
      .returning();
    return updated;
  }

  async deleteBybitCredential(id: string): Promise<boolean> {
    const result = await db.delete(bybitCredentials).where(eq(bybitCredentials.id, id));
    return result.rowCount ? result.rowCount > 0 : false;
  }

  // === Bybit Mirror Config (per credential) ===
  async getBybitMirrorConfig(bybitCredentialId: string): Promise<BybitMirrorConfig | undefined> {
    const results = await db
      .select()
      .from(bybitMirrorConfig)
      .where(eq(bybitMirrorConfig.bybitCredentialId, bybitCredentialId))
      .limit(1);
    return results[0];
  }

  async getBybitMirrorConfigs(): Promise<BybitMirrorConfig[]> {
    return db.select().from(bybitMirrorConfig);
  }

  async upsertBybitMirrorConfig(bybitCredentialId: string, config: Partial<Omit<InsertBybitMirrorConfig, 'bybitCredentialId'>>): Promise<BybitMirrorConfig> {
    const existing = await this.getBybitMirrorConfig(bybitCredentialId);

    if (existing) {
      const [updated] = await db
        .update(bybitMirrorConfig)
        .set({ ...config, updatedAt: sql`NOW()` })
        .where(eq(bybitMirrorConfig.id, existing.id))
        .returning();
      return updated;
    }

    const [created] = await db
      .insert(bybitMirrorConfig)
      .values({ bybitCredentialId, ...config })
      .returning();
    return created;
  }

  // === Bybit Mirror Positions (per credential) ===
  async getBybitMirrorPositions(bybitCredentialId?: string, status?: string): Promise<BybitMirrorPosition[]> {
    const conditions = [];
    if (bybitCredentialId) {
      conditions.push(eq(bybitMirrorPositions.bybitCredentialId, bybitCredentialId));
    }
    if (status) {
      conditions.push(eq(bybitMirrorPositions.status, status));
    }

    if (conditions.length > 0) {
      return db
        .select()
        .from(bybitMirrorPositions)
        .where(and(...conditions))
        .orderBy(desc(bybitMirrorPositions.createdAt));
    }
    return db
      .select()
      .from(bybitMirrorPositions)
      .orderBy(desc(bybitMirrorPositions.createdAt));
  }

  async getBybitMirrorPositionByAsterId(bybitCredentialId: string, asterPositionId: string): Promise<BybitMirrorPosition | undefined> {
    const results = await db
      .select()
      .from(bybitMirrorPositions)
      .where(and(
        eq(bybitMirrorPositions.bybitCredentialId, bybitCredentialId),
        eq(bybitMirrorPositions.asterPositionId, asterPositionId)
      ))
      .limit(1);
    return results[0];
  }

  async createBybitMirrorPosition(position: InsertBybitMirrorPosition): Promise<BybitMirrorPosition> {
    const [created] = await db.insert(bybitMirrorPositions).values(position).returning();
    return created;
  }

  async updateBybitMirrorPosition(id: string, position: Partial<InsertBybitMirrorPosition>): Promise<BybitMirrorPosition | undefined> {
    const [updated] = await db
      .update(bybitMirrorPositions)
      .set({ ...position, updatedAt: sql`NOW()` })
      .where(eq(bybitMirrorPositions.id, id))
      .returning();
    return updated;
  }

  async updateBybitMirrorPositionByAsterId(bybitCredentialId: string, asterPositionId: string, position: Partial<InsertBybitMirrorPosition>): Promise<BybitMirrorPosition | undefined> {
    const [updated] = await db
      .update(bybitMirrorPositions)
      .set({ ...position, updatedAt: sql`NOW()` })
      .where(and(
        eq(bybitMirrorPositions.bybitCredentialId, bybitCredentialId),
        eq(bybitMirrorPositions.asterPositionId, asterPositionId)
      ))
      .returning();
    return updated;
  }

  async deleteBybitMirrorPositions(bybitCredentialId?: string): Promise<number> {
    if (bybitCredentialId) {
      const result = await db
        .delete(bybitMirrorPositions)
        .where(eq(bybitMirrorPositions.bybitCredentialId, bybitCredentialId))
        .returning();
      return result.length;
    }
    const result = await db.delete(bybitMirrorPositions).returning();
    return result.length;
  }

  // === Bybit Mirror Logs (per credential) ===
  async getBybitMirrorLogs(bybitCredentialId: string, limit: number = 50): Promise<BybitMirrorLog[]> {
    return db
      .select()
      .from(bybitMirrorLogs)
      .where(eq(bybitMirrorLogs.bybitCredentialId, bybitCredentialId))
      .orderBy(desc(bybitMirrorLogs.timestamp))
      .limit(limit);
  }

  async createBybitMirrorLog(log: InsertBybitMirrorLog): Promise<BybitMirrorLog> {
    const [created] = await db.insert(bybitMirrorLogs).values(log).returning();
    return created;
  }

  async clearBybitMirrorLogs(bybitCredentialId?: string): Promise<void> {
    if (bybitCredentialId) {
      await db.delete(bybitMirrorLogs).where(eq(bybitMirrorLogs.bybitCredentialId, bybitCredentialId));
    } else {
      await db.delete(bybitMirrorLogs);
    }
  }
}
