import type { Position, InsertPosition } from "@shared/schema";
import type { PositionWithPnL, TradingSignal } from "./types";
import { storage } from "../storage";

export class PositionManager {
  private credentialId: string | null = null;

  setCredentialId(credentialId: string): void {
    this.credentialId = credentialId;
  }

  /**
   * Create new position from trading signal
   */
  async createPosition(
    signal: TradingSignal,
    asterPositionId?: string,
    takeProfitOrderId?: string,
    stopLossOrderId?: string
  ): Promise<Position> {
    const positionData: InsertPosition = {
      symbol: signal.symbol,
      side: signal.side,
      entryPrice: signal.entryPrice.toString(),
      currentPrice: signal.entryPrice.toString(),
      currentSize: (signal.size / signal.entryPrice).toString(), // Convert USD to token amount
      totalCostUsd: signal.size.toString(),
      leverage: signal.leverage,
      marginType: signal.marginType,
      takeProfitPrice: signal.takeProfitPrice.toString(),
      stopLossPrice: signal.stopLossPrice.toString(),
      unrealizedPnl: "0",
      realizedPnl: "0",
      status: "OPEN",
      asterPositionId: asterPositionId ?? null,
      takeProfitOrderId: takeProfitOrderId ?? null,
      stopLossOrderId: stopLossOrderId ?? null,
    };

    return await storage.createPosition(positionData, this.credentialId!);
  }

  /**
   * Add to existing position (DCA)
   */
  async addToPosition(
    positionId: string,
    additionalSize: number,
    entryPrice: number
  ): Promise<Position | undefined> {
    const position = await storage.getPosition(positionId, this.credentialId!);

    if (!position || position.status !== "OPEN") {
      return undefined;
    }

    const currentSize = parseFloat(position.currentSize);
    const currentEntryPrice = parseFloat(position.entryPrice);
    const currentCost = parseFloat(position.totalCostUsd);

    // Calculate new average entry price
    const additionalTokens = additionalSize / entryPrice;
    const newTotalTokens = currentSize + additionalTokens;
    const newTotalCost = currentCost + additionalSize;
    const newAverageEntry = newTotalCost / newTotalTokens;

    // Recalculate TP/SL based on new average entry
    const tpPercent =
      parseFloat(position.takeProfitPrice) / currentEntryPrice - 1;
    const slPercent = 1 - parseFloat(position.stopLossPrice) / currentEntryPrice;

    const side = position.side as "LONG" | "SHORT";
    const newTpPrice =
      side === "LONG"
        ? newAverageEntry * (1 + tpPercent)
        : newAverageEntry * (1 - tpPercent);
    const newSlPrice =
      side === "LONG"
        ? newAverageEntry * (1 - slPercent)
        : newAverageEntry * (1 + slPercent);

    const updateData = {
      currentSize: newTotalTokens.toString(),
      totalCostUsd: newTotalCost.toString(),
      entryPrice: newAverageEntry.toString(),
      takeProfitPrice: newTpPrice.toString(),
      stopLossPrice: newSlPrice.toString(),
      lastDcaPrice: entryPrice.toString(), // Track last DCA price for future DCA validation
    };
    console.log(`📝 addToPosition update: lastDcaPrice=${entryPrice}, data=`, JSON.stringify(updateData));
    return await storage.updatePosition(positionId, updateData);
  }

  /**
   * Update position with current market price and calculate P&L
   */
  async updatePositionPrice(
    positionId: string,
    currentPrice: number
  ): Promise<Position | undefined> {
    const position = await storage.getPosition(positionId, this.credentialId!);

    if (!position || position.status !== "OPEN") {
      return undefined;
    }

    const pnlData = this.calculatePnL(position, currentPrice);

    return await storage.updatePosition(positionId, {
      currentPrice: currentPrice.toString(),
      unrealizedPnl: pnlData.unrealizedPnl.toString(),
    });
  }

  /**
   * Calculate P&L for position
   */
  calculatePnL(
    position: Position,
    currentPrice?: number
  ): {
    unrealizedPnl: number;
    unrealizedPnlPercent: number;
    shouldTakeProfit: boolean;
    shouldStopLoss: boolean;
  } {
    const entryPrice = parseFloat(position.entryPrice);
    const price = currentPrice ?? parseFloat(position.currentPrice ?? entryPrice.toString());
    const size = parseFloat(position.currentSize);
    const leverage = position.leverage;
    const totalCost = parseFloat(position.totalCostUsd);
    const tpPrice = parseFloat(position.takeProfitPrice);
    const slPrice = parseFloat(position.stopLossPrice);

    let unrealizedPnl = 0;

    if (position.side === "LONG") {
      // Long: profit when price goes up
      const priceDiff = price - entryPrice;
      unrealizedPnl = priceDiff * size;
    } else {
      // Short: profit when price goes down
      const priceDiff = entryPrice - price;
      unrealizedPnl = priceDiff * size;
    }

    // PnL percentage is relative to the margin (totalCost), not notional
    // With 10x leverage and $10 margin, a $10 profit = 100% gain
    const unrealizedPnlPercent = (unrealizedPnl / totalCost) * 100;

    // Check TP/SL conditions
    const shouldTakeProfit =
      position.side === "LONG" ? price >= tpPrice : price <= tpPrice;
    const shouldStopLoss =
      position.side === "LONG" ? price <= slPrice : price >= slPrice;

    return {
      unrealizedPnl,
      unrealizedPnlPercent,
      shouldTakeProfit,
      shouldStopLoss,
    };
  }

  /**
   * Get position with calculated P&L
   */
  async getPositionWithPnL(
    positionId: string,
    currentPrice?: number
  ): Promise<PositionWithPnL | null> {
    const position = await storage.getPosition(positionId, this.credentialId!);

    if (!position) {
      return null;
    }

    const pnlData = this.calculatePnL(position, currentPrice);
    const price =
      currentPrice ?? parseFloat(position.currentPrice ?? position.entryPrice);

    return {
      id: position.id,
      symbol: position.symbol,
      side: position.side as "LONG" | "SHORT",
      entryPrice: parseFloat(position.entryPrice),
      currentPrice: price,
      currentSize: parseFloat(position.currentSize),
      totalCostUsd: parseFloat(position.totalCostUsd),
      leverage: position.leverage,
      marginType: position.marginType,
      takeProfitPrice: parseFloat(position.takeProfitPrice),
      stopLossPrice: parseFloat(position.stopLossPrice),
      unrealizedPnl: pnlData.unrealizedPnl,
      unrealizedPnlPercent: pnlData.unrealizedPnlPercent,
      shouldTakeProfit: pnlData.shouldTakeProfit,
      shouldStopLoss: pnlData.shouldStopLoss,
      status: position.status,
      createdAt: position.createdAt,
    };
  }

  /**
   * Get all open positions with P&L
   */
  async getAllOpenPositionsWithPnL(
    priceMap?: Map<string, number>
  ): Promise<PositionWithPnL[]> {
    const positions = await storage.getOpenPositions(this.credentialId!);

    return positions.map((position) => {
      const currentPrice = priceMap?.get(position.symbol);
      const pnlData = this.calculatePnL(position, currentPrice);
      const price =
        currentPrice ?? parseFloat(position.currentPrice ?? position.entryPrice);

      return {
        id: position.id,
        symbol: position.symbol,
        side: position.side as "LONG" | "SHORT",
        entryPrice: parseFloat(position.entryPrice),
        currentPrice: price,
        currentSize: parseFloat(position.currentSize),
        totalCostUsd: parseFloat(position.totalCostUsd),
        leverage: position.leverage,
        marginType: position.marginType,
        takeProfitPrice: parseFloat(position.takeProfitPrice),
        stopLossPrice: parseFloat(position.stopLossPrice),
        unrealizedPnl: pnlData.unrealizedPnl,
        unrealizedPnlPercent: pnlData.unrealizedPnlPercent,
        shouldTakeProfit: pnlData.shouldTakeProfit,
        shouldStopLoss: pnlData.shouldStopLoss,
        status: position.status,
        createdAt: position.createdAt,
      };
    });
  }

  /**
   * Close position
   */
  async closePosition(
    positionId: string,
    closeReason: "TAKE_PROFIT" | "STOP_LOSS" | "MANUAL" | "EMERGENCY",
    realizedPnl: number
  ): Promise<Position | undefined> {
    return await storage.closePosition(
      positionId,
      closeReason,
      realizedPnl.toString()
    );
  }

  /**
   * Mark position as closing (order submitted but not filled yet)
   */
  async markPositionClosing(positionId: string): Promise<Position | undefined> {
    return await storage.updatePosition(positionId, {
      status: "CLOSING",
    });
  }

  /**
   * Get position statistics
   */
  async getPositionStats(): Promise<{
    totalOpenPositions: number;
    totalCapitalDeployed: number;
    totalUnrealizedPnl: number;
    avgPnlPercent: number;
    positionsBySymbol: Map<string, number>;
  }> {
    const openPositions = await storage.getOpenPositions(this.credentialId!);

    let totalCapitalDeployed = 0;
    let totalUnrealizedPnl = 0;
    const positionsBySymbol = new Map<string, number>();

    for (const position of openPositions) {
      const cost = parseFloat(position.totalCostUsd);
      const pnl = parseFloat(position.unrealizedPnl ?? "0");

      totalCapitalDeployed += cost;
      totalUnrealizedPnl += pnl;

      positionsBySymbol.set(
        position.symbol,
        (positionsBySymbol.get(position.symbol) ?? 0) + 1
      );
    }

    const avgPnlPercent =
      totalCapitalDeployed > 0
        ? (totalUnrealizedPnl / totalCapitalDeployed) * 100
        : 0;

    return {
      totalOpenPositions: openPositions.length,
      totalCapitalDeployed,
      totalUnrealizedPnl,
      avgPnlPercent,
      positionsBySymbol,
    };
  }
}

