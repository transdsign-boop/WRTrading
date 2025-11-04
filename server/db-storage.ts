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
  apiCredentials,
  liquidationEvents,
  trades,
  positions,
} from "@shared/schema";
import { eq, desc } from "drizzle-orm";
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
    const query = db.select().from(positions);

    if (openOnly) {
      return query.where(eq(positions.isOpen, true));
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
}
