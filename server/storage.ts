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
} from "@shared/schema";

export interface IStorage {
  getApiCredentials(): Promise<ApiCredential[]>;
  getApiCredential(id: string): Promise<ApiCredential | undefined>;
  createApiCredential(credential: InsertApiCredential): Promise<ApiCredential>;
  updateApiCredential(id: string, credential: Partial<InsertApiCredential>): Promise<ApiCredential | undefined>;
  deleteApiCredential(id: string): Promise<boolean>;

  getLiquidationEvents(limit?: number): Promise<LiquidationEvent[]>;
  createLiquidationEvent(event: InsertLiquidationEvent): Promise<LiquidationEvent>;

  getTrades(limit?: number, credentialId?: string): Promise<Trade[]>;
  createTrade(trade: InsertTrade, credentialId?: string): Promise<Trade>;
  updateTrade(id: string, trade: Partial<InsertTrade>): Promise<Trade | undefined>;

  getPositions(credentialId?: string, openOnly?: boolean): Promise<Position[]>;
  getPosition(id: string, credentialId?: string): Promise<Position | undefined>;
  createPosition(position: InsertPosition, credentialId?: string): Promise<Position>;
  updatePosition(id: string, position: Partial<InsertPosition>): Promise<Position | undefined>;

  // Trading Config
  getTradingConfig(credentialId?: string): Promise<TradingConfig | undefined>;
  upsertTradingConfig(config: Partial<InsertTradingConfig>, credentialId?: string): Promise<TradingConfig>;
  setInitialBalance(balance: number): Promise<void>;

  // Asset Strategy Config
  getAssetStrategyConfigs(credentialId?: string): Promise<AssetStrategyConfig[]>;
  getAssetStrategyConfig(symbol: string, credentialId?: string): Promise<AssetStrategyConfig | undefined>;
  getEnabledStrategyConfigs(credentialId?: string): Promise<AssetStrategyConfig[]>;
  upsertAssetStrategyConfig(config: InsertAssetStrategyConfig, credentialId?: string): Promise<AssetStrategyConfig>;
  updateAssetStrategyConfig(symbol: string, config: Partial<InsertAssetStrategyConfig>, credentialId?: string): Promise<AssetStrategyConfig | undefined>;

  // Enhanced Position methods
  getPositionBySymbolAndStatus(symbol: string, status: string, credentialId?: string): Promise<Position | undefined>;
  getPositionBySymbolStatusAndSide(symbol: string, status: string, side: string, credentialId?: string): Promise<Position | undefined>;
  getOpenPositions(credentialId?: string): Promise<Position[]>;
  getClosedPositions(credentialId?: string, limit?: number): Promise<Position[]>;
  closePosition(id: string, closeReason: string, realizedPnl: string): Promise<Position | undefined>;

  // Enhanced Trade methods
  getTradesByPosition(positionId: string, credentialId?: string): Promise<Trade[]>;
  getTradesByType(tradeType: string, limit?: number, credentialId?: string): Promise<Trade[]>;

  // Error Log methods
  getErrorLogs(filter?: {
    level?: string;
    category?: string;
    symbol?: string;
    limit?: number;
    since?: Date;
  }): Promise<ErrorLog[]>;
  createErrorLog(log: InsertErrorLog): Promise<ErrorLog>;
  clearErrorLogs(): Promise<void>;
  getErrorLogsCounts(): Promise<{ errors: number; warnings: number; info: number; total: number }>;

  // Balance Snapshots
  saveBalanceSnapshot(snapshot: InsertBalanceSnapshot): Promise<BalanceSnapshot>;
  getBalanceSnapshots(credentialId: string, limit?: number): Promise<BalanceSnapshot[]>;
  getBalanceSnapshotsSince(credentialId: string, since: Date): Promise<BalanceSnapshot[]>;

  // Daily Equity Snapshots (HyroTrader drawdown tracking)
  saveDailyEquitySnapshot(snapshot: InsertDailyEquitySnapshot): Promise<DailyEquitySnapshot>;
  getDailyEquitySnapshot(credentialId: string, date: string): Promise<DailyEquitySnapshot | undefined>;
  getDailyEquitySnapshots(credentialId: string, days?: number): Promise<DailyEquitySnapshot[]>;
  updatePeakEquity(credentialId: string, date: string, peakEquity: string): Promise<DailyEquitySnapshot | undefined>;
  updateLowestEquity(credentialId: string, date: string, lowestEquity: string): Promise<DailyEquitySnapshot | undefined>;
}

import { DbStorage } from "./db-storage";

export const storage = new DbStorage();
