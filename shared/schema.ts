import { sql } from "drizzle-orm";
import { pgTable, text, varchar, timestamp, decimal, boolean, integer, uniqueIndex, index, date } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const apiCredentials = pgTable("api_credentials", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  apiKey: text("api_key").notNull(),
  apiSecret: text("api_secret").notNull(),
  exchange: text("exchange").notNull().default("bybit"),
  testnet: boolean("testnet").notNull().default(false),
  demo: boolean("demo").notNull().default(false),
  isActive: boolean("is_active").notNull().default(true),
  initialBalance: decimal("initial_balance", { precision: 20, scale: 2 }),
  // HyroTrader challenge configuration
  challengeType: text("challenge_type").notNull().default("2-step"), // "1-step" | "2-step" | "funded"
  dailyDrawdownLimit: decimal("daily_drawdown_limit", { precision: 5, scale: 2 }).notNull().default("5.00"),
  maxDrawdownLimit: decimal("max_drawdown_limit", { precision: 5, scale: 2 }).notNull().default("10.00"),
  profitTarget: decimal("profit_target", { precision: 5, scale: 2 }).notNull().default("10.00"),
  maxRiskPerTrade: decimal("max_risk_per_trade", { precision: 5, scale: 2 }).notNull().default("3.00"),
  maxMarginPercent: decimal("max_margin_percent", { precision: 5, scale: 2 }).notNull().default("25.00"),
  maxNotionalMultiple: decimal("max_notional_multiple", { precision: 5, scale: 2 }).notNull().default("2.00"),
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
  uniqueLiquidation: uniqueIndex("unique_liquidation_idx").on(
    table.pair,
    table.side,
    table.amount,
    table.price,
    table.timestamp
  ),
}));

export const tradingConfig = pgTable("trading_config", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialId: varchar("credential_id").notNull().references(() => apiCredentials.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  positionDirectionMode: varchar("position_direction_mode", { length: 20 }).notNull().default("both"),
  strategyMode: varchar("strategy_mode", { length: 20 }).notNull().default("counter"),
  maxConcurrentPositions: integer("max_concurrent_positions").notNull().default(5),
  maxCapitalPerAssetPercent: decimal("max_capital_per_asset_percent", { precision: 5, scale: 2 }).notNull().default("25"),
  globalTakeProfitPercent: decimal("global_take_profit_percent", { precision: 5, scale: 2 }),
  globalStopLossPercent: decimal("global_stop_loss_percent", { precision: 5, scale: 2 }),
  initialBalance: decimal("initial_balance", { precision: 20, scale: 2 }),
  entryDelayMinutes: integer("entry_delay_minutes").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const assetStrategyConfig = pgTable("asset_strategy_config", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialId: varchar("credential_id").notNull().references(() => apiCredentials.id, { onDelete: "cascade" }),
  symbol: text("symbol").notNull(),
  enabled: boolean("enabled").notNull().default(false),
  takeProfitPercent: decimal("take_profit_percent", { precision: 5, scale: 2 }).notNull().default("2"),
  stopLossPercent: decimal("stop_loss_percent", { precision: 5, scale: 2 }).notNull().default("1"),
  leverage: integer("leverage").notNull().default(5),
  marginType: text("margin_type").notNull().default("isolated"),
  tier1Percentile: integer("tier1_percentile").notNull().default(20),
  tier1PositionSize: decimal("tier1_position_size", { precision: 5, scale: 2 }).notNull().default("1"),
  tier2Percentile: integer("tier2_percentile").notNull().default(60),
  tier2PositionSize: decimal("tier2_position_size", { precision: 5, scale: 2 }).notNull().default("3"),
  tier3Percentile: integer("tier3_percentile").notNull().default(95),
  tier3PositionSize: decimal("tier3_position_size", { precision: 5, scale: 2 }).notNull().default("5"),
  dcaMultiplier: decimal("dca_multiplier", { precision: 5, scale: 2 }).notNull().default("1.5"),
  maxDcaCount: integer("max_dca_count").notNull().default(2),
  maxPositionSizePercent: decimal("max_position_size_percent", { precision: 5, scale: 2 }).notNull().default("20"),
  cooldownSeconds: integer("cooldown_seconds").notNull().default(60),
  longLiquidationStrategy: text("long_liquidation_strategy").notNull().default("reversal"),
  shortLiquidationStrategy: text("short_liquidation_strategy").notNull().default("reversal"),
  longBasePositionSizePercent: decimal("long_base_position_size_percent", { precision: 5, scale: 2 }),
  shortBasePositionSizePercent: decimal("short_base_position_size_percent", { precision: 5, scale: 2 }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const positions = pgTable("positions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialId: varchar("credential_id").notNull().references(() => apiCredentials.id, { onDelete: "cascade" }),
  symbol: text("symbol").notNull(),
  side: text("side").notNull(),
  entryPrice: decimal("entry_price", { precision: 20, scale: 8 }).notNull(),
  lastDcaPrice: decimal("last_dca_price", { precision: 20, scale: 8 }),
  currentPrice: decimal("current_price", { precision: 20, scale: 8 }),
  currentSize: decimal("current_size", { precision: 20, scale: 8 }).notNull(),
  totalCostUsd: decimal("total_cost_usd", { precision: 20, scale: 2 }).notNull(),
  leverage: integer("leverage").notNull(),
  marginType: text("margin_type").notNull(),
  takeProfitPrice: decimal("take_profit_price", { precision: 20, scale: 8 }).notNull(),
  stopLossPrice: decimal("stop_loss_price", { precision: 20, scale: 8 }).notNull(),
  unrealizedPnl: decimal("unrealized_pnl", { precision: 20, scale: 2 }).default("0"),
  realizedPnl: decimal("realized_pnl", { precision: 20, scale: 2 }).default("0"),
  status: text("status").notNull().default("OPEN"),
  exchangeOrderId: text("exchange_order_id"),
  takeProfitOrderId: text("take_profit_order_id"),
  stopLossOrderId: text("stop_loss_order_id"),
  closeReason: text("close_reason"),
  source: text("source").notNull().default("BOT_CREATED"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  closedAt: timestamp("closed_at"),
});

export const trades = pgTable("trades", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialId: varchar("credential_id").notNull().references(() => apiCredentials.id, { onDelete: "cascade" }),
  positionId: varchar("position_id").references(() => positions.id),
  tradeType: text("trade_type").notNull(),
  side: text("side").notNull(),
  symbol: text("symbol").notNull(),
  price: decimal("price", { precision: 20, scale: 8 }).notNull(),
  size: decimal("size", { precision: 20, scale: 8 }).notNull(),
  costUsd: decimal("cost_usd", { precision: 20, scale: 2 }).notNull(),
  leverage: integer("leverage"),
  liquidationEventId: varchar("liquidation_event_id").references(() => liquidationEvents.id),
  exchangeOrderId: text("exchange_order_id"),
  status: text("status").notNull().default("pending"),
  errorMessage: text("error_message"),
  closeReason: text("close_reason"),
  executedAt: timestamp("executed_at").notNull().defaultNow(),
});

export const errorLogs = pgTable("error_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialId: varchar("credential_id").references(() => apiCredentials.id, { onDelete: "cascade" }),
  timestamp: timestamp("timestamp").notNull().defaultNow(),
  level: text("level").notNull(),
  category: text("category").notNull(),
  message: text("message").notNull(),
  details: text("details"),
  symbol: text("symbol"),
  positionId: varchar("position_id").references(() => positions.id),
});

export const balanceSnapshots = pgTable("balance_snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialId: varchar("credential_id").notNull().references(() => apiCredentials.id, { onDelete: "cascade" }),
  balance: decimal("balance", { precision: 20, scale: 8 }).notNull(),
  timestamp: timestamp("timestamp").notNull().defaultNow(),
});

// Daily equity snapshots for HyroTrader drawdown tracking
export const dailyEquitySnapshots = pgTable("daily_equity_snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialId: varchar("credential_id").notNull().references(() => apiCredentials.id, { onDelete: "cascade" }),
  date: date("date").notNull(),
  startOfDayEquity: decimal("start_of_day_equity", { precision: 20, scale: 2 }).notNull(),
  peakEquity: decimal("peak_equity", { precision: 20, scale: 2 }).notNull(),
  lowestEquity: decimal("lowest_equity", { precision: 20, scale: 2 }).notNull(),
  endOfDayEquity: decimal("end_of_day_equity", { precision: 20, scale: 2 }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  uniqueCredentialDate: uniqueIndex("unique_credential_date_idx").on(table.credentialId, table.date),
}));

// --- Insert Schemas ---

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

export const insertDailyEquitySnapshotSchema = createInsertSchema(dailyEquitySnapshots).omit({
  id: true,
  createdAt: true,
});

// --- TypeScript Types ---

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

export type InsertDailyEquitySnapshot = z.infer<typeof insertDailyEquitySnapshotSchema>;
export type DailyEquitySnapshot = typeof dailyEquitySnapshots.$inferSelect;
