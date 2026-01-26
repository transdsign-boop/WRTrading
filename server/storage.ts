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
  getClosedPositions(credentialId?: string): Promise<Position[]>;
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

  // Investors
  getInvestors(): Promise<Investor[]>;
  getInvestor(id: string): Promise<Investor | undefined>;
  createInvestor(investor: InsertInvestor): Promise<Investor>;
  updateInvestor(id: string, investor: Partial<InsertInvestor>): Promise<Investor | undefined>;
  deleteInvestor(id: string): Promise<boolean>;

  // Investor Allocations
  getInvestorAllocations(credentialId?: string, investorId?: string): Promise<InvestorAllocation[]>;
  getInvestorAllocation(id: string): Promise<InvestorAllocation | undefined>;
  createInvestorAllocation(allocation: InsertInvestorAllocation): Promise<InvestorAllocation>;
  updateInvestorAllocation(id: string, allocation: Partial<InsertInvestorAllocation>): Promise<InvestorAllocation | undefined>;
  deleteInvestorAllocation(id: string): Promise<boolean>;

  // Saved Configurations
  getSavedConfigurations(): Promise<SavedConfiguration[]>;
  getSavedConfiguration(id: string): Promise<SavedConfiguration | undefined>;
  createSavedConfiguration(config: InsertSavedConfiguration): Promise<SavedConfiguration>;
  updateSavedConfiguration(id: string, config: Partial<InsertSavedConfiguration>): Promise<SavedConfiguration | undefined>;
  deleteSavedConfiguration(id: string): Promise<boolean>;

  // Momentum Analysis Cache
  getMomentumAnalysisCache(liquidationId: string): Promise<MomentumAnalysisCache | undefined>;
  getMomentumAnalysisCacheBatch(liquidationIds: string[]): Promise<Map<string, MomentumAnalysisCache>>;
  getMomentumAnalysisCacheBySymbol(symbol: string): Promise<MomentumAnalysisCache[]>;
  getMomentumAnalysisCacheCount(symbol: string): Promise<number>;
  getAllCachedLiquidationIds(): Promise<Set<string>>;
  createMomentumAnalysisCache(cache: InsertMomentumAnalysisCache): Promise<MomentumAnalysisCache>;

  // Income History
  getIncomeHistory(credentialId: string, options?: { incomeType?: string; startTime?: Date; endTime?: Date; limit?: number }): Promise<IncomeHistory[]>;
  getIncomeHistoryByTranId(credentialId: string, tranId: string): Promise<IncomeHistory | undefined>;
  createIncomeHistory(income: InsertIncomeHistory): Promise<IncomeHistory>;
  getLatestIncomeTimestamp(credentialId: string): Promise<Date | null>;

  // User Preferences (syncs across dev/published)
  getUserPreference(key: string): Promise<string | null>;
  getUserPreferences(): Promise<Record<string, string>>;
  setUserPreference(key: string, value: string): Promise<UserPreference>;
  deleteUserPreference(key: string): Promise<boolean>;

  // Bybit Credentials (supports multiple accounts)
  getBybitCredentials(): Promise<BybitCredential[]>;
  getBybitCredential(id: string): Promise<BybitCredential | undefined>;
  createBybitCredential(credential: InsertBybitCredential): Promise<BybitCredential>;
  updateBybitCredential(id: string, credential: Partial<InsertBybitCredential>): Promise<BybitCredential | undefined>;
  deleteBybitCredential(id: string): Promise<boolean>;

  // Bybit Mirror Config (per credential)
  getBybitMirrorConfig(bybitCredentialId: string): Promise<BybitMirrorConfig | undefined>;
  getBybitMirrorConfigs(): Promise<BybitMirrorConfig[]>;
  upsertBybitMirrorConfig(bybitCredentialId: string, config: Partial<Omit<InsertBybitMirrorConfig, 'bybitCredentialId'>>): Promise<BybitMirrorConfig>;

  // Bybit Mirror Positions (per credential)
  getBybitMirrorPositions(bybitCredentialId?: string, status?: string): Promise<BybitMirrorPosition[]>;
  getBybitMirrorPositionByAsterId(bybitCredentialId: string, asterPositionId: string): Promise<BybitMirrorPosition | undefined>;
  createBybitMirrorPosition(position: InsertBybitMirrorPosition): Promise<BybitMirrorPosition>;
  updateBybitMirrorPosition(id: string, position: Partial<InsertBybitMirrorPosition>): Promise<BybitMirrorPosition | undefined>;
  updateBybitMirrorPositionByAsterId(bybitCredentialId: string, asterPositionId: string, position: Partial<InsertBybitMirrorPosition>): Promise<BybitMirrorPosition | undefined>;
  deleteBybitMirrorPositions(bybitCredentialId?: string): Promise<number>;

  // Bybit Mirror Logs (per credential)
  getBybitMirrorLogs(bybitCredentialId: string, limit?: number): Promise<BybitMirrorLog[]>;
  createBybitMirrorLog(log: InsertBybitMirrorLog): Promise<BybitMirrorLog>;
  clearBybitMirrorLogs(bybitCredentialId?: string): Promise<void>;
}

import { DbStorage } from "./db-storage";

export const storage = new DbStorage();
