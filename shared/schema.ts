import { sql } from "drizzle-orm";
import { pgTable, text, varchar, timestamp, decimal, boolean, integer, uniqueIndex, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const apiCredentials = pgTable("api_credentials", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  apiKey: text("api_key").notNull(),
  apiSecret: text("api_secret").notNull(),
  exchange: text("exchange").notNull().default("aster"),
  isActive: boolean("is_active").notNull().default(true),
  initialBalance: decimal("initial_balance", { precision: 20, scale: 2 }), // Starting balance for profit tracking
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const liquidationEvents = pgTable("liquidation_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  pair: text("pair").notNull(),
  side: text("side").notNull(),
  amount: decimal("amount", { precision: 20, scale: 8 }).notNull(),
  price: decimal("price", { precision: 20, scale: 8 }).notNull(),
  timestamp: timestamp("timestamp").notNull().defaultNow(),
  exchange: text("exchange").notNull().default("aster"),
}, (table) => ({
  // Unique constraint to prevent duplicate liquidations
  uniqueLiquidation: uniqueIndex("unique_liquidation_idx").on(
    table.pair,
    table.side,
    table.amount,
    table.price,
    table.timestamp
  ),
}));

// Momentum analysis cache - stores pre-calculated analysis per liquidation
export const momentumAnalysisCache = pgTable("momentum_analysis_cache", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  liquidationId: varchar("liquidation_id").notNull().references(() => liquidationEvents.id, { onDelete: "cascade" }),
  symbol: text("symbol").notNull(),
  side: text("side").notNull(), // SHORT or LONG
  liquidationPrice: decimal("liquidation_price", { precision: 20, scale: 8 }).notNull(),
  liquidationTimestamp: timestamp("liquidation_timestamp").notNull(),
  maxPriceInWindow: decimal("max_price_in_window", { precision: 20, scale: 8 }).notNull(),
  minPriceInWindow: decimal("min_price_in_window", { precision: 20, scale: 8 }).notNull(),
  maxChangePercent: decimal("max_change_percent", { precision: 10, scale: 4 }).notNull(),
  minChangePercent: decimal("min_change_percent", { precision: 10, scale: 4 }).notNull(),
  // First breach tracking - stores per-candle high/low changes to determine first breach at any threshold
  // Format: JSON array of {high: number, low: number} for each candle (percent change from liquidation price)
  candleChanges: text("candle_changes"), // nullable for backward compat with old cache entries
  lookAheadMinutes: integer("look_ahead_minutes").notNull().default(15),
  analyzedAt: timestamp("analyzed_at").notNull().defaultNow(),
}, (table) => ({
  // Index for fast lookups by symbol
  symbolIdx: index("momentum_cache_symbol_idx").on(table.symbol),
  // Unique constraint - one analysis per liquidation
  uniqueAnalysis: uniqueIndex("unique_momentum_analysis_idx").on(table.liquidationId),
}));

// Trading configuration - one config per credential
export const tradingConfig = pgTable("trading_config", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialId: varchar("credential_id").notNull().references(() => apiCredentials.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  hedgeModeEnabled: boolean("hedge_mode_enabled").notNull().default(false),
  positionDirectionMode: varchar("position_direction_mode", { length: 20 }).notNull().default("both"), // "long_only", "both", "short_only"
  strategyMode: varchar("strategy_mode", { length: 20 }).notNull().default("counter"), // "counter" or "momentum"
  maxConcurrentPositions: integer("max_concurrent_positions").notNull().default(5),
  maxCapitalPerAssetPercent: decimal("max_capital_per_asset_percent", { precision: 5, scale: 2 }).notNull().default("25"), // 25% of available balance per asset
  globalTakeProfitPercent: decimal("global_take_profit_percent", { precision: 5, scale: 2 }),
  globalStopLossPercent: decimal("global_stop_loss_percent", { precision: 5, scale: 2 }),
  initialBalance: decimal("initial_balance", { precision: 20, scale: 2 }),
  entryDelayMinutes: integer("entry_delay_minutes").notNull().default(0), // Delay in minutes before executing entry (0-10)
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Per-asset strategy configuration - one config per symbol per credential
export const assetStrategyConfig = pgTable("asset_strategy_config", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialId: varchar("credential_id").notNull().references(() => apiCredentials.id, { onDelete: "cascade" }),
  symbol: text("symbol").notNull(),
  enabled: boolean("enabled").notNull().default(false),
  takeProfitPercent: decimal("take_profit_percent", { precision: 5, scale: 2 }).notNull().default("2"),
  stopLossPercent: decimal("stop_loss_percent", { precision: 5, scale: 2 }).notNull().default("1"),
  leverage: integer("leverage").notNull().default(5),
  marginType: text("margin_type").notNull().default("isolated"), // 'cross' or 'isolated'
  // 3-Tier Position Sizing System
  // Tier 1: Smaller liquidations (default P20 → 1%)
  tier1Percentile: integer("tier1_percentile").notNull().default(20),
  tier1PositionSize: decimal("tier1_position_size", { precision: 5, scale: 2 }).notNull().default("1"),
  // Tier 2: Medium liquidations (default P60 → 3%)
  tier2Percentile: integer("tier2_percentile").notNull().default(60),
  tier2PositionSize: decimal("tier2_position_size", { precision: 5, scale: 2 }).notNull().default("3"),
  // Tier 3: Large liquidations (default P95 → 5%)
  tier3Percentile: integer("tier3_percentile").notNull().default(95),
  tier3PositionSize: decimal("tier3_position_size", { precision: 5, scale: 2 }).notNull().default("5"),
  dcaMultiplier: decimal("dca_multiplier", { precision: 5, scale: 2 }).notNull().default("1.5"),
  maxPositionSizePercent: decimal("max_position_size_percent", { precision: 5, scale: 2 }).notNull().default("20"), // 20% of available balance
  cooldownSeconds: integer("cooldown_seconds").notNull().default(60),
  // Per-side strategy: "reversal" or "continuation"
  // After LONG liquidation (price falling): reversal=go LONG, continuation=go SHORT
  longLiquidationStrategy: text("long_liquidation_strategy").notNull().default("reversal"),
  // After SHORT liquidation (price rising): reversal=go SHORT, continuation=go LONG
  shortLiquidationStrategy: text("short_liquidation_strategy").notNull().default("reversal"),
  // Per-side position sizing (optional, falls back to tier-based sizing if not set)
  longBasePositionSizePercent: decimal("long_base_position_size_percent", { precision: 5, scale: 2 }),
  shortBasePositionSizePercent: decimal("short_base_position_size_percent", { precision: 5, scale: 2 }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Active positions tracking
export const positions = pgTable("positions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialId: varchar("credential_id").notNull().references(() => apiCredentials.id, { onDelete: "cascade" }), // Links position to specific API credential
  symbol: text("symbol").notNull(),
  side: text("side").notNull(), // 'LONG' or 'SHORT'
  entryPrice: decimal("entry_price", { precision: 20, scale: 8 }).notNull(),
  lastDcaPrice: decimal("last_dca_price", { precision: 20, scale: 8 }), // Track last DCA price for better-price validation
  currentPrice: decimal("current_price", { precision: 20, scale: 8 }),
  currentSize: decimal("current_size", { precision: 20, scale: 8 }).notNull(),
  totalCostUsd: decimal("total_cost_usd", { precision: 20, scale: 2 }).notNull(),
  leverage: integer("leverage").notNull(),
  marginType: text("margin_type").notNull(),
  takeProfitPrice: decimal("take_profit_price", { precision: 20, scale: 8 }).notNull(),
  stopLossPrice: decimal("stop_loss_price", { precision: 20, scale: 8 }).notNull(),
  unrealizedPnl: decimal("unrealized_pnl", { precision: 20, scale: 2 }).default("0"),
  realizedPnl: decimal("realized_pnl", { precision: 20, scale: 2 }).default("0"),
  status: text("status").notNull().default("OPEN"), // 'OPEN', 'CLOSING', 'CLOSED'
  asterPositionId: text("aster_position_id"), // ID from Aster DEX
  takeProfitOrderId: text("take_profit_order_id"), // TP order ID from exchange
  stopLossOrderId: text("stop_loss_order_id"), // SL order ID from exchange
  closeReason: text("close_reason"), // 'TAKE_PROFIT', 'STOP_LOSS', 'MANUAL', 'HUMAN_TRADE', 'EMERGENCY'
  source: text("source").notNull().default("BOT_CREATED"), // 'BOT_CREATED' or 'IMPORTED' - tracks if position was opened by bot or imported from exchange
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  closedAt: timestamp("closed_at"),
});

// Trade execution history
export const trades = pgTable("trades", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialId: varchar("credential_id").notNull().references(() => apiCredentials.id, { onDelete: "cascade" }), // Links trade to specific API credential
  positionId: varchar("position_id").references(() => positions.id),
  tradeType: text("trade_type").notNull(), // 'ENTRY', 'DCA', 'TAKE_PROFIT', 'STOP_LOSS', 'MANUAL', 'HUMAN_TRADE', 'EMERGENCY'
  side: text("side").notNull(), // 'BUY' or 'SELL'
  symbol: text("symbol").notNull(),
  price: decimal("price", { precision: 20, scale: 8 }).notNull(),
  size: decimal("size", { precision: 20, scale: 8 }).notNull(),
  costUsd: decimal("cost_usd", { precision: 20, scale: 2 }).notNull(),
  leverage: integer("leverage"),
  liquidationEventId: varchar("liquidation_event_id").references(() => liquidationEvents.id),
  asterOrderId: text("aster_order_id"), // Order ID from Aster DEX
  status: text("status").notNull().default("pending"), // 'pending', 'executed', 'failed'
  errorMessage: text("error_message"),
  closeReason: text("close_reason"), // Optional reason for closing a position
  executedAt: timestamp("executed_at").notNull().defaultNow(),
});

export const errorLogs = pgTable("error_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialId: varchar("credential_id").references(() => apiCredentials.id, { onDelete: "cascade" }),
  timestamp: timestamp("timestamp").notNull().defaultNow(),
  level: text("level").notNull(), // 'ERROR', 'WARNING', 'INFO'
  category: text("category").notNull(),
  message: text("message").notNull(),
  details: text("details"),
  symbol: text("symbol"),
  positionId: varchar("position_id").references(() => positions.id),
});

// Balance snapshots - periodic recordings of account balance for continuous PnL graphing
export const balanceSnapshots = pgTable("balance_snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialId: varchar("credential_id").notNull().references(() => apiCredentials.id, { onDelete: "cascade" }),
  balance: decimal("balance", { precision: 20, scale: 8 }).notNull(), // Total account balance with unrealized P&L
  timestamp: timestamp("timestamp").notNull().defaultNow(),
});

// Investors - track individual investors for performance allocation
export const investors = pgTable("investors", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  email: text("email"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Investor allocations - track capital allocation per investor per credential
export const investorAllocations = pgTable("investor_allocations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  investorId: varchar("investor_id").notNull().references(() => investors.id, { onDelete: "cascade" }),
  credentialId: varchar("credential_id").notNull().references(() => apiCredentials.id, { onDelete: "cascade" }),
  allocatedCapital: decimal("allocated_capital", { precision: 20, scale: 2 }).notNull(), // Amount of capital allocated to this investor
  startDate: timestamp("start_date").notNull().defaultNow(), // When this allocation started
  endDate: timestamp("end_date"), // When this allocation ended (null if active)
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Income history - synced from exchange for PNL tracking
export const incomeHistory = pgTable("income_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialId: varchar("credential_id").notNull().references(() => apiCredentials.id, { onDelete: "cascade" }),
  tranId: text("tran_id").notNull().unique(), // Transaction ID from exchange (unique to prevent duplicates)
  symbol: text("symbol").notNull(),
  incomeType: text("income_type").notNull(), // 'REALIZED_PNL', 'COMMISSION', 'FUNDING_FEE', etc.
  income: decimal("income", { precision: 20, scale: 8 }).notNull(),
  asset: text("asset").notNull().default("USDT"),
  info: text("info"), // Additional info from exchange
  tradeId: text("trade_id"), // Associated trade ID if applicable
  timestamp: timestamp("timestamp").notNull(),
});

// User preferences - store UI settings that sync across dev/published versions
export const userPreferences = pgTable("user_preferences", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  key: text("key").notNull(), // Preference key (e.g., 'selectedCredentialId', 'momentumThreshold')
  value: text("value").notNull(), // JSON-encoded value
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  { unique: uniqueIndex("user_preferences_key_idx").on(table.key) }
]);

// Saved configurations - save/load trading configs and strategies
export const savedConfigurations = pgTable("saved_configurations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(), // User-friendly name for this configuration
  description: text("description"), // Optional description
  globalConfig: text("global_config").notNull(), // JSON string of TradingConfig
  strategies: text("strategies").notNull(), // JSON string of AssetStrategyConfig[]
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertApiCredentialSchema = createInsertSchema(apiCredentials).omit({
  id: true,
  createdAt: true,
});

export const insertLiquidationEventSchema = createInsertSchema(liquidationEvents).omit({
  id: true,
}).partial({
  timestamp: true,
});

export const insertTradingConfigSchema = createInsertSchema(tradingConfig).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertAssetStrategyConfigSchema = createInsertSchema(assetStrategyConfig).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertPositionSchema = createInsertSchema(positions).omit({
  id: true,
  credentialId: true,
  createdAt: true,
  updatedAt: true,
  closedAt: true,
});

export const insertTradeSchema = createInsertSchema(trades).omit({
  id: true,
  credentialId: true,
  executedAt: true,
});

export const insertErrorLogSchema = createInsertSchema(errorLogs).omit({
  id: true,
}).partial({
  timestamp: true,
});

export const insertBalanceSnapshotSchema = createInsertSchema(balanceSnapshots).omit({
  id: true,
}).partial({
  timestamp: true,
});

export const insertInvestorSchema = createInsertSchema(investors).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertInvestorAllocationSchema = createInsertSchema(investorAllocations).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).partial({
  startDate: true,
  endDate: true,
});

export const insertIncomeHistorySchema = createInsertSchema(incomeHistory).omit({
  id: true,
});

export const insertUserPreferenceSchema = createInsertSchema(userPreferences).omit({
  id: true,
  updatedAt: true,
});

export type InsertApiCredential = z.infer<typeof insertApiCredentialSchema>;
export type ApiCredential = typeof apiCredentials.$inferSelect;

export type InsertLiquidationEvent = z.infer<typeof insertLiquidationEventSchema>;
export type LiquidationEvent = typeof liquidationEvents.$inferSelect;

export type InsertTradingConfig = z.infer<typeof insertTradingConfigSchema>;
export type TradingConfig = typeof tradingConfig.$inferSelect;

export type InsertAssetStrategyConfig = z.infer<typeof insertAssetStrategyConfigSchema>;
export type AssetStrategyConfig = typeof assetStrategyConfig.$inferSelect;

export type InsertPosition = z.infer<typeof insertPositionSchema>;
export type Position = typeof positions.$inferSelect;

export type InsertTrade = z.infer<typeof insertTradeSchema>;
export type Trade = typeof trades.$inferSelect;

export type InsertBalanceSnapshot = z.infer<typeof insertBalanceSnapshotSchema>;
export type BalanceSnapshot = typeof balanceSnapshots.$inferSelect;

export type InsertErrorLog = z.infer<typeof insertErrorLogSchema>;
export type ErrorLog = typeof errorLogs.$inferSelect;

export type InsertInvestor = z.infer<typeof insertInvestorSchema>;
export type Investor = typeof investors.$inferSelect;

export type InsertInvestorAllocation = z.infer<typeof insertInvestorAllocationSchema>;
export type InvestorAllocation = typeof investorAllocations.$inferSelect;

export type InsertIncomeHistory = z.infer<typeof insertIncomeHistorySchema>;
export type IncomeHistory = typeof incomeHistory.$inferSelect;

export type InsertUserPreference = z.infer<typeof insertUserPreferenceSchema>;
export type UserPreference = typeof userPreferences.$inferSelect;

export const insertSavedConfigurationSchema = createInsertSchema(savedConfigurations).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertSavedConfiguration = z.infer<typeof insertSavedConfigurationSchema>;
export type SavedConfiguration = typeof savedConfigurations.$inferSelect;

// Bybit credentials (supports multiple accounts)
export const bybitCredentials = pgTable("bybit_credentials", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull().default("Bybit"),
  apiKey: text("api_key").notNull(),
  apiSecret: text("api_secret").notNull(),
  testnet: boolean("testnet").notNull().default(false),
  demo: boolean("demo").notNull().default(false),  // Bybit Demo Trading (api-demo.bybit.com)
  isActive: boolean("is_active").notNull().default(true),  // Enable/disable this account
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Bybit mirror configuration (one per Bybit credential)
export const bybitMirrorConfig = pgTable("bybit_mirror_config", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bybitCredentialId: varchar("bybit_credential_id").notNull().references(() => bybitCredentials.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  positionSizeMultiplier: decimal("position_size_multiplier", { precision: 5, scale: 2 }).notNull().default("1.00"),
  fixedSlPercent: decimal("fixed_sl_percent", { precision: 5, scale: 2 }).notNull().default("20.00"),
  leverage: integer("leverage").notNull().default(1), // Independent leverage for Bybit (1-100)
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Track Bybit order IDs for each Aster position (one per Bybit credential)
export const bybitMirrorPositions = pgTable("bybit_mirror_positions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bybitCredentialId: varchar("bybit_credential_id").notNull().references(() => bybitCredentials.id, { onDelete: "cascade" }),
  asterPositionId: varchar("aster_position_id").notNull(),
  bybitOrderId: text("bybit_order_id"),
  bybitTpOrderId: text("bybit_tp_order_id"),
  bybitSlOrderId: text("bybit_sl_order_id"),
  symbol: text("symbol").notNull(),
  side: text("side").notNull(),
  size: decimal("size", { precision: 20, scale: 8 }),
  entryPrice: decimal("entry_price", { precision: 20, scale: 8 }),
  status: text("status").notNull().default("open"), // open, closed, failed
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Bybit mirror activity logs (persisted per credential)
export const bybitMirrorLogs = pgTable("bybit_mirror_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  bybitCredentialId: varchar("bybit_credential_id").notNull().references(() => bybitCredentials.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // 'info' | 'success' | 'warning' | 'error'
  action: text("action").notNull(),
  details: text("details").notNull(),
  timestamp: timestamp("timestamp").notNull().defaultNow(),
});

export const insertBybitCredentialSchema = createInsertSchema(bybitCredentials).omit({
  id: true,
  createdAt: true,
});

export const insertBybitMirrorConfigSchema = createInsertSchema(bybitMirrorConfig).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertBybitMirrorPositionSchema = createInsertSchema(bybitMirrorPositions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertBybitMirrorLogSchema = createInsertSchema(bybitMirrorLogs).omit({
  id: true,
  timestamp: true,
});

export type InsertBybitCredential = z.infer<typeof insertBybitCredentialSchema>;
export type BybitCredential = typeof bybitCredentials.$inferSelect;

export type InsertBybitMirrorConfig = z.infer<typeof insertBybitMirrorConfigSchema>;
export type BybitMirrorConfig = typeof bybitMirrorConfig.$inferSelect;

export type InsertBybitMirrorPosition = z.infer<typeof insertBybitMirrorPositionSchema>;
export type BybitMirrorPosition = typeof bybitMirrorPositions.$inferSelect;

export type InsertBybitMirrorLog = z.infer<typeof insertBybitMirrorLogSchema>;
export type BybitMirrorLog = typeof bybitMirrorLogs.$inferSelect;

export const insertMomentumAnalysisCacheSchema = createInsertSchema(momentumAnalysisCache).omit({
  id: true,
  analyzedAt: true,
});

export type InsertMomentumAnalysisCache = z.infer<typeof insertMomentumAnalysisCacheSchema>;
export type MomentumAnalysisCache = typeof momentumAnalysisCache.$inferSelect;
