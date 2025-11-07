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
  type TradingAsset,
  type InsertTradingAsset,
  type TradingConfig,
  type InsertTradingConfig,
  type AssetStrategyConfig,
  type InsertAssetStrategyConfig,
  type ErrorLog,
  type InsertErrorLog,
  apiCredentials,
  liquidationEvents,
  trades,
  positions,
  tradingAssets,
  tradingConfig,
  assetStrategyConfig,
  errorLogs,
} from "@shared/schema";
import { eq, desc, sql, and, gte } from "drizzle-orm";
import type { IStorage } from "./storage";

export class DbStorage implements IStorage {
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
    const result = await db.insert(liquidationEvents).values(event).returning();
    return result[0];
  }

  async getTrades(limit?: number): Promise<Trade[]> {
    const query = db.select().from(trades).orderBy(desc(trades.executedAt));

    if (limit) {
      return query.limit(limit);
    }

    return query;
  }

  async createTrade(trade: InsertTrade): Promise<Trade> {
    const result = await db.insert(trades).values(trade).returning();
    return result[0];
  }

  async updateTrade(id: string, trade: Partial<InsertTrade>): Promise<Trade | undefined> {
    const result = await db.update(trades)
      .set(trade)
      .where(eq(trades.id, id))
      .returning();
    return result[0];
  }

  async getPositions(openOnly?: boolean): Promise<Position[]> {
    const query = db.select().from(positions).orderBy(desc(positions.createdAt));

    if (openOnly) {
      return query.where(eq(positions.status, "OPEN"));
    }

    return query;
  }

  async getPosition(id: string): Promise<Position | undefined> {
    const result = await db.select().from(positions).where(eq(positions.id, id)).limit(1);
    return result[0];
  }

  async createPosition(position: InsertPosition): Promise<Position> {
    const result = await db.insert(positions).values(position).returning();
    return result[0];
  }

  async updatePosition(id: string, position: Partial<InsertPosition>): Promise<Position | undefined> {
    const result = await db.update(positions)
      .set(position)
      .where(eq(positions.id, id))
      .returning();
    return result[0];
  }

  async getTradingAssets(): Promise<TradingAsset[]> {
    return db.select().from(tradingAssets).orderBy(tradingAssets.symbol);
  }

  async getTradingAsset(symbol: string): Promise<TradingAsset | undefined> {
    const result = await db.select().from(tradingAssets).where(eq(tradingAssets.symbol, symbol)).limit(1);
    return result[0];
  }

  async upsertTradingAsset(asset: InsertTradingAsset): Promise<TradingAsset> {
    const result = await db
      .insert(tradingAssets)
      .values({ ...asset, updatedAt: sql`NOW()` })
      .onConflictDoUpdate({
        target: tradingAssets.symbol,
        set: { ...asset, updatedAt: sql`NOW()` },
      })
      .returning();
    return result[0];
  }

  async updateTradingAsset(symbol: string, asset: Partial<InsertTradingAsset>): Promise<TradingAsset | undefined> {
    const result = await db
      .update(tradingAssets)
      .set({ ...asset, updatedAt: sql`NOW()` })
      .where(eq(tradingAssets.symbol, symbol))
      .returning();
    return result[0];
  }

  async getEnabledAssets(): Promise<string[]> {
    const result = await db
      .select({ symbol: tradingAssets.symbol })
      .from(tradingAssets)
      .where(eq(tradingAssets.isEnabled, true));
    return result.map(r => r.symbol);
  }

  // Trading Config
  async getTradingConfig(): Promise<TradingConfig | undefined> {
    const result = await db.select().from(tradingConfig).limit(1);
    return result[0];
  }

  async upsertTradingConfig(config: Partial<InsertTradingConfig>): Promise<TradingConfig> {
    const existing = await this.getTradingConfig();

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
      .values(config)
      .returning();
    return result[0];
  }

  async setInitialBalance(balance: number): Promise<void> {
    await this.upsertTradingConfig({
      initialBalance: balance.toString(),
    });
  }

  // Asset Strategy Config
  async getAssetStrategyConfigs(): Promise<AssetStrategyConfig[]> {
    return db.select().from(assetStrategyConfig).orderBy(assetStrategyConfig.symbol);
  }

  async getAssetStrategyConfig(symbol: string): Promise<AssetStrategyConfig | undefined> {
    const result = await db
      .select()
      .from(assetStrategyConfig)
      .where(eq(assetStrategyConfig.symbol, symbol))
      .limit(1);
    return result[0];
  }

  async getEnabledStrategyConfigs(): Promise<AssetStrategyConfig[]> {
    return db
      .select()
      .from(assetStrategyConfig)
      .where(eq(assetStrategyConfig.enabled, true));
  }

  async upsertAssetStrategyConfig(config: InsertAssetStrategyConfig): Promise<AssetStrategyConfig> {
    const result = await db
      .insert(assetStrategyConfig)
      .values({ ...config, updatedAt: sql`NOW()` })
      .onConflictDoUpdate({
        target: assetStrategyConfig.symbol,
        set: { ...config, updatedAt: sql`NOW()` },
      })
      .returning();
    return result[0];
  }

  async updateAssetStrategyConfig(
    symbol: string,
    config: Partial<InsertAssetStrategyConfig>
  ): Promise<AssetStrategyConfig | undefined> {
    const result = await db
      .update(assetStrategyConfig)
      .set({ ...config, updatedAt: sql`NOW()` })
      .where(eq(assetStrategyConfig.symbol, symbol))
      .returning();
    return result[0];
  }

  // Enhanced Position methods
  async getPositionBySymbolAndStatus(symbol: string, status: string): Promise<Position | undefined> {
    const result = await db
      .select()
      .from(positions)
      .where(and(eq(positions.symbol, symbol), eq(positions.status, status)))
      .limit(1);
    return result[0];
  }

  async getPositionBySymbolStatusAndSide(symbol: string, status: string, side: string): Promise<Position | undefined> {
    const result = await db
      .select()
      .from(positions)
      .where(and(eq(positions.symbol, symbol), eq(positions.status, status), eq(positions.side, side)))
      .limit(1);
    return result[0];
  }

  async getOpenPositions(): Promise<Position[]> {
    return db
      .select()
      .from(positions)
      .where(eq(positions.status, "OPEN"))
      .orderBy(desc(positions.createdAt));
  }

  async getClosedPositions(): Promise<Position[]> {
    return db
      .select()
      .from(positions)
      .where(eq(positions.status, "CLOSED"))
      .orderBy(desc(positions.closedAt));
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
  async getTradesByPosition(positionId: string): Promise<Trade[]> {
    return db
      .select()
      .from(trades)
      .where(eq(trades.positionId, positionId))
      .orderBy(desc(trades.executedAt));
  }

  async getTradesByType(tradeType: string, limit?: number): Promise<Trade[]> {
    const query = db
      .select()
      .from(trades)
      .where(eq(trades.tradeType, tradeType))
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
}
