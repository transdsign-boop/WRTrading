import type { LiquidationEvent, AssetStrategyConfig } from "@shared/schema";

// Trading signal from liquidation event
export interface TradingSignal {
  symbol: string;
  side: "LONG" | "SHORT"; // Opposite of liquidation side
  entryPrice: number;
  size: number; // Calculated position size in USD
  leverage: number;
  marginType: "cross" | "isolated";
  takeProfitPrice: number;
  stopLossPrice: number;
  liquidationEvent: LiquidationEvent;
  strategyConfig: AssetStrategyConfig;
  liquidationSizeUsd: number;
  percentile: number;
  timestamp: Date;
}

// Risk check result
export interface RiskCheckResult {
  allowed: boolean;
  reason?: string;
  checks: {
    globalEnabled: boolean;
    assetEnabled: boolean;
    percentileThreshold: boolean;
    maxPositions: boolean;
    maxCapitalPerAsset: boolean;
    positionSizeLimit: boolean;
    cooldownPeriod: boolean;
  };
}

// Order execution request
export interface OrderRequest {
  symbol: string;
  side: "BUY" | "SELL";
  size: number;
  leverage: number;
  marginType: "cross" | "isolated";
  orderType: "MARKET" | "LIMIT";
  price?: number;
  positionSide?: "LONG" | "SHORT"; // For hedge mode
}

// Order execution result
export interface OrderResult {
  success: boolean;
  orderId?: string;
  executedPrice?: number;
  executedSize?: number;
  error?: string;
  tradeId?: string;
  takeProfitOrderId?: string;
  stopLossOrderId?: string;
  timestamp?: Date;
}

// Position with calculated P&L
export interface PositionWithPnL {
  id: string;
  symbol: string;
  side: "LONG" | "SHORT";
  entryPrice: number;
  currentPrice: number;
  currentSize: number;
  totalCostUsd: number;
  leverage: number;
  marginType: string;
  takeProfitPrice: number;
  stopLossPrice: number;
  takeProfitOrderId?: string | null;
  stopLossOrderId?: string | null;
  unrealizedPnl: number;
  unrealizedPnlPercent: number;
  shouldTakeProfit: boolean;
  shouldStopLoss: boolean;
  status: string;
  createdAt: Date;
}

// DCA calculation result
export interface DcaCalculation {
  shouldDca: boolean;
  newSize: number; // Additional size to add
  reason?: string;
  newAverageEntry?: number;
  newTotalCost?: number;
}
