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
  type DailyEquitySnapshot,
  type InsertDailyEquitySnapshot,
  apiCredentials,
  liquidationEvents,
  trades,
  positions,
  tradingConfig,
  assetStrategyConfig,
  errorLogs,
  balanceSnapshots,
  dailyEquitySnapshots,
} from "@shared/schema";
import { eq, desc, sql, and, gte, lte } from "drizzle-orm";
import type { IStorage } from "./storage";

export class DbStorage implements IStorage {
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
    const result = await db.update(positions)
      .set(position)
      .where(eq(positions.id, id))
      .returning();
    return result[0];
  }

  // Trading Config
  async getTradingConfig(credentialId?: string): Promise<TradingConfig | undefined> {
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

    const existing = await this.getAssetStrategyConfig(config.symbol, targetCredentialId);

    if (existing) {
      const result = await db
        .update(assetStrategyConfig)
        .set({ ...config, updatedAt: sql`NOW()` })
        .where(eq(assetStrategyConfig.id, existing.id))
        .returning();
      return result[0];
    }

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

    if (conditions.length > 0) {
      query = query.where(and(...conditions)) as any;
    }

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
      errors: allLogs.filter((l: { level: string }) => l.level === "ERROR").length,
      warnings: allLogs.filter((l: { level: string }) => l.level === "WARNING").length,
      info: allLogs.filter((l: { level: string }) => l.level === "INFO").length,
      total: allLogs.length,
    };
  }

  // Balance Snapshots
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

  // Daily Equity Snapshots (HyroTrader drawdown tracking)
  async saveDailyEquitySnapshot(snapshot: InsertDailyEquitySnapshot): Promise<DailyEquitySnapshot> {
    const [result] = await db.insert(dailyEquitySnapshots).values(snapshot).returning();
    return result;
  }

  async getDailyEquitySnapshot(credentialId: string, date: string): Promise<DailyEquitySnapshot | undefined> {
    const result = await db
      .select()
      .from(dailyEquitySnapshots)
      .where(and(
        eq(dailyEquitySnapshots.credentialId, credentialId),
        eq(dailyEquitySnapshots.date, date)
      ))
      .limit(1);
    return result[0];
  }

  async getDailyEquitySnapshots(credentialId: string, days?: number): Promise<DailyEquitySnapshot[]> {
    const query = db
      .select()
      .from(dailyEquitySnapshots)
      .where(eq(dailyEquitySnapshots.credentialId, credentialId))
      .orderBy(desc(dailyEquitySnapshots.date));

    if (days) {
      return query.limit(days);
    }
    return query;
  }

  async updatePeakEquity(credentialId: string, date: string, peakEquity: string): Promise<DailyEquitySnapshot | undefined> {
    const result = await db
      .update(dailyEquitySnapshots)
      .set({ peakEquity })
      .where(and(
        eq(dailyEquitySnapshots.credentialId, credentialId),
        eq(dailyEquitySnapshots.date, date)
      ))
      .returning();
    return result[0];
  }

  async updateLowestEquity(credentialId: string, date: string, lowestEquity: string): Promise<DailyEquitySnapshot | undefined> {
    const result = await db
      .update(dailyEquitySnapshots)
      .set({ lowestEquity })
      .where(and(
        eq(dailyEquitySnapshots.credentialId, credentialId),
        eq(dailyEquitySnapshots.date, date)
      ))
      .returning();
    return result[0];
  }
}
