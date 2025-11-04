import { 
  type ApiCredential, 
  type InsertApiCredential,
  type LiquidationEvent,
  type InsertLiquidationEvent,
  type Trade,
  type InsertTrade,
  type Position,
  type InsertPosition,
} from "@shared/schema";
import { randomUUID } from "crypto";

export interface IStorage {
  getApiCredentials(): Promise<ApiCredential[]>;
  getApiCredential(id: string): Promise<ApiCredential | undefined>;
  createApiCredential(credential: InsertApiCredential): Promise<ApiCredential>;
  updateApiCredential(id: string, credential: Partial<InsertApiCredential>): Promise<ApiCredential | undefined>;
  deleteApiCredential(id: string): Promise<boolean>;

  getLiquidationEvents(limit?: number): Promise<LiquidationEvent[]>;
  createLiquidationEvent(event: InsertLiquidationEvent): Promise<LiquidationEvent>;

  getTrades(limit?: number): Promise<Trade[]>;
  createTrade(trade: InsertTrade): Promise<Trade>;
  updateTrade(id: string, trade: Partial<InsertTrade>): Promise<Trade | undefined>;

  getPositions(openOnly?: boolean): Promise<Position[]>;
  getPosition(id: string): Promise<Position | undefined>;
  createPosition(position: InsertPosition): Promise<Position>;
  updatePosition(id: string, position: Partial<InsertPosition>): Promise<Position | undefined>;
}

export class MemStorage implements IStorage {
  private apiCredentials: Map<string, ApiCredential>;
  private liquidationEvents: Map<string, LiquidationEvent>;
  private trades: Map<string, Trade>;
  private positions: Map<string, Position>;

  constructor() {
    this.apiCredentials = new Map();
    this.liquidationEvents = new Map();
    this.trades = new Map();
    this.positions = new Map();
  }

  async getApiCredentials(): Promise<ApiCredential[]> {
    return Array.from(this.apiCredentials.values());
  }

  async getApiCredential(id: string): Promise<ApiCredential | undefined> {
    return this.apiCredentials.get(id);
  }

  async createApiCredential(insertCredential: InsertApiCredential): Promise<ApiCredential> {
    const id = randomUUID();
    const credential: ApiCredential = {
      name: insertCredential.name,
      apiKey: insertCredential.apiKey,
      apiSecret: insertCredential.apiSecret,
      exchange: insertCredential.exchange ?? "aster",
      isActive: insertCredential.isActive ?? true,
      id,
      createdAt: new Date(),
    };
    this.apiCredentials.set(id, credential);
    return credential;
  }

  async updateApiCredential(id: string, update: Partial<InsertApiCredential>): Promise<ApiCredential | undefined> {
    const credential = this.apiCredentials.get(id);
    if (!credential) return undefined;
    
    const updated = { ...credential, ...update };
    this.apiCredentials.set(id, updated);
    return updated;
  }

  async deleteApiCredential(id: string): Promise<boolean> {
    return this.apiCredentials.delete(id);
  }

  async getLiquidationEvents(limit?: number): Promise<LiquidationEvent[]> {
    const events = Array.from(this.liquidationEvents.values())
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
    return limit ? events.slice(0, limit) : events;
  }

  async createLiquidationEvent(insertEvent: InsertLiquidationEvent): Promise<LiquidationEvent> {
    const id = randomUUID();
    const event: LiquidationEvent = {
      pair: insertEvent.pair,
      side: insertEvent.side,
      amount: insertEvent.amount,
      price: insertEvent.price,
      exchange: insertEvent.exchange ?? "aster",
      id,
      timestamp: insertEvent.timestamp ?? new Date(),
    };
    this.liquidationEvents.set(id, event);
    return event;
  }

  async getTrades(limit?: number): Promise<Trade[]> {
    const trades = Array.from(this.trades.values())
      .sort((a, b) => b.executedAt.getTime() - a.executedAt.getTime());
    return limit ? trades.slice(0, limit) : trades;
  }

  async createTrade(insertTrade: InsertTrade): Promise<Trade> {
    const id = randomUUID();
    const trade: Trade = {
      pair: insertTrade.pair,
      side: insertTrade.side,
      amount: insertTrade.amount,
      price: insertTrade.price,
      status: insertTrade.status ?? "pending",
      pnl: insertTrade.pnl ?? null,
      liquidationEventId: insertTrade.liquidationEventId ?? null,
      id,
      executedAt: new Date(),
    };
    this.trades.set(id, trade);
    return trade;
  }

  async updateTrade(id: string, update: Partial<InsertTrade>): Promise<Trade | undefined> {
    const trade = this.trades.get(id);
    if (!trade) return undefined;
    
    const updated = { ...trade, ...update };
    this.trades.set(id, updated);
    return updated;
  }

  async getPositions(openOnly?: boolean): Promise<Position[]> {
    const positions = Array.from(this.positions.values());
    return openOnly ? positions.filter(p => p.isOpen) : positions;
  }

  async getPosition(id: string): Promise<Position | undefined> {
    return this.positions.get(id);
  }

  async createPosition(insertPosition: InsertPosition): Promise<Position> {
    const id = randomUUID();
    const position: Position = {
      pair: insertPosition.pair,
      side: insertPosition.side,
      amount: insertPosition.amount,
      entryPrice: insertPosition.entryPrice,
      currentPrice: insertPosition.currentPrice ?? null,
      unrealizedPnl: insertPosition.unrealizedPnl ?? null,
      isOpen: insertPosition.isOpen ?? true,
      id,
      openedAt: new Date(),
      closedAt: null,
    };
    this.positions.set(id, position);
    return position;
  }

  async updatePosition(id: string, update: Partial<InsertPosition>): Promise<Position | undefined> {
    const position = this.positions.get(id);
    if (!position) return undefined;
    
    const updated = { ...position, ...update };
    this.positions.set(id, updated);
    return updated;
  }
}

import { DbStorage } from "./db-storage";

export const storage = new DbStorage();
