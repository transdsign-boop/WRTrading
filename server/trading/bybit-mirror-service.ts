import crypto from "crypto";
import { BybitClient } from "../bybit-client";
import { storage } from "../storage";
import type { BybitMirrorConfig, BybitCredential } from "@shared/schema";

export interface MirrorLogEntry {
  id: string;
  timestamp: string;
  type: "info" | "success" | "warning" | "error";
  action: string;
  details: string;
}

interface MirrorEntryParams {
  asterPositionId: string;
  symbol: string;
  side: "LONG" | "SHORT";
  size: number;
  entryPrice: number;
  leverage: number;
  marginType: "isolated" | "cross";
  takeProfitPrice?: number;
  stopLossPrice?: number;
}

interface MirrorCloseParams {
  asterPositionId: string;
  symbol: string;
  side: "LONG" | "SHORT";
  reason: "TAKE_PROFIT" | "STOP_LOSS" | "MANUAL" | "DCA" | string;
}

interface MirrorDcaParams {
  asterPositionId: string;
  symbol: string;
  side: "LONG" | "SHORT";
  additionalSize: number;
  dcaPrice: number;
  newTotalSize: number;
  newAvgEntry: number;
  takeProfitPrice?: number;
  stopLossPrice?: number;
}

interface MirrorTpSlParams {
  asterPositionId: string;
  symbol: string;
  positionSide: "LONG" | "SHORT";
  quantity: number;
  takeProfitPrice: number;
  stopLossPrice: number;
}

class BybitMirrorService {
  private client: BybitClient | null = null;
  private config: BybitMirrorConfig | null = null;
  private credentials: BybitCredential | null = null;
  private initialized = false;
  private logs: MirrorLogEntry[] = [];
  private maxLogs = 100;

  /**
   * Add a log entry
   */
  private addLog(type: MirrorLogEntry["type"], action: string, details: string): void {
    const entry: MirrorLogEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      type,
      action,
      details,
    };
    this.logs.unshift(entry);
    // Keep only the last maxLogs entries
    if (this.logs.length > this.maxLogs) {
      this.logs = this.logs.slice(0, this.maxLogs);
    }
    console.log(`[BybitMirror] ${type.toUpperCase()}: ${action} - ${details}`);
  }

  /**
   * Get recent logs
   */
  getLogs(limit = 50): MirrorLogEntry[] {
    return this.logs.slice(0, limit);
  }

  /**
   * Clear logs
   */
  clearLogs(): void {
    this.logs = [];
  }

  /**
   * Initialize or reinitialize the mirror service
   */
  async initialize(): Promise<void> {
    try {
      // Load config
      this.config = (await storage.getBybitMirrorConfig()) ?? null;
      this.credentials = (await storage.getBybitCredentials()) ?? null;

      // If mirroring is enabled and credentials exist, create client
      if (this.config?.enabled && this.credentials) {
        this.client = new BybitClient({
          apiKey: this.credentials.apiKey,
          apiSecret: this.credentials.apiSecret,
          testnet: this.credentials.testnet,
          demo: this.credentials.demo,
        });

        // Test connection
        try {
          await this.client.getAccountInfo();
          this.addLog("success", "Service Initialized", "Connected to Bybit successfully (hedge mode)");
        } catch (error: any) {
          this.addLog("error", "Connection Failed", error.message);
          this.client = null;
        }
      } else {
        this.client = null;
        if (!this.config?.enabled) {
          this.addLog("info", "Service Disabled", "Mirroring is currently disabled");
        } else if (!this.credentials) {
          this.addLog("warning", "No Credentials", "Cannot connect without API credentials");
        }
      }

      this.initialized = true;
    } catch (error: any) {
      this.addLog("error", "Initialization Error", error.message);
      this.client = null;
      this.initialized = true;
    }
  }

  /**
   * Check if mirroring is enabled and ready
   */
  isEnabled(): boolean {
    const enabled = !!(this.config?.enabled && this.client);
    if (!enabled) {
      console.log(`[BybitMirror] isEnabled=false: config.enabled=${this.config?.enabled}, clientConnected=${!!this.client}, initialized=${this.initialized}`);
    }
    return enabled;
  }

  /**
   * Get detailed status for debugging
   */
  getStatus(): { enabled: boolean; configEnabled: boolean; clientConnected: boolean; initialized: boolean } {
    return {
      enabled: this.isEnabled(),
      configEnabled: !!this.config?.enabled,
      clientConnected: !!this.client,
      initialized: this.initialized,
    };
  }

  /**
   * Get the position size multiplier
   */
  getPositionSizeMultiplier(): number {
    return parseFloat(this.config?.positionSizeMultiplier || "1.00");
  }

  /**
   * Get the fixed stop loss percentage (default 20%)
   */
  getFixedSlPercent(): number {
    return parseFloat(this.config?.fixedSlPercent || "20.00");
  }

  /**
   * Mirror a new position entry to Bybit
   */
  async mirrorEntry(params: MirrorEntryParams): Promise<void> {
    if (!this.isEnabled() || !this.client) {
      return;
    }

    const {
      asterPositionId,
      symbol,
      side,
      size,
      entryPrice,
      leverage,
      marginType,
      takeProfitPrice,
      stopLossPrice,
    } = params;

    this.addLog("info", "Entry Started", `${side} ${symbol} size=${size} @ ${entryPrice}`);

    try {
      // Calculate adjusted size based on multiplier
      const multiplier = this.getPositionSizeMultiplier();
      const adjustedSize = size * multiplier;

      // Get instrument info for precision
      const instrumentInfo = await this.client.getInstrumentInfo(symbol);
      const qtyStep = parseFloat(instrumentInfo.qtyStep);
      const minQty = parseFloat(instrumentInfo.minOrderQty);

      // Round size to valid step
      let roundedSize = Math.floor(adjustedSize / qtyStep) * qtyStep;
      if (roundedSize < minQty) {
        this.addLog("warning", "Size Adjusted", `Size ${roundedSize.toFixed(4)} below minimum ${minQty}, using minimum`);
        roundedSize = minQty;
      }

      // Setup position settings - always use 1x leverage on Bybit (regardless of AsterDex)
      const bybitLeverage = 1;
      try {
        await this.client.setLeverage(symbol, bybitLeverage);
        this.addLog("info", "Leverage Set", `${symbol} leverage set to ${bybitLeverage}x (fixed)`);
      } catch (e: any) {
        this.addLog("warning", "Leverage Warning", e.message);
      }

      try {
        const bybitMarginType = marginType === "isolated" ? "ISOLATED" : "CROSS";
        await this.client.setMarginType(symbol, bybitMarginType);
        this.addLog("info", "Margin Type Set", `${symbol} margin type set to ${bybitMarginType}`);
      } catch (e: any) {
        this.addLog("warning", "Margin Type Warning", e.message);
      }

      // Place the order using hedge mode (positionIdx: 1=Long, 2=Short)
      const orderSide = side === "LONG" ? "Buy" : "Sell";
      const positionIdx = side === "LONG" ? 1 : 2; // Hedge mode

      const orderResult = await this.client.placeOrder({
        symbol,
        side: orderSide,
        orderType: "Market",
        qty: roundedSize.toFixed(countDecimals(qtyStep)),
        positionIdx,
      });

      this.addLog("success", "Order Placed", `${side} ${symbol} qty=${roundedSize.toFixed(4)} orderId=${orderResult.orderId}`);

      // Create mirror position record
      await storage.createBybitMirrorPosition({
        asterPositionId,
        bybitOrderId: orderResult.orderId,
        symbol,
        side,
        size: roundedSize.toString(),
        entryPrice: entryPrice.toString(),
        status: "open",
      });

      // Set TP as limit order on book, and always use 4% SL (ignore AsterDex SL)
      // Small delay to ensure position is open
      await new Promise((resolve) => setTimeout(resolve, 500));

      const tickSize = parseFloat(instrumentInfo.tickSize);
      const pricePrecision = countDecimals(tickSize);

      // Calculate 4% SL from entry price (always, regardless of AsterDex SL)
      const slPercent = this.getFixedSlPercent();
      const calculatedSlPrice = side === "LONG"
        ? entryPrice * (1 - slPercent / 100)
        : entryPrice * (1 + slPercent / 100);

      // Set SL using trading stop (conditional order)
      try {
        await this.client.setTradingStop({
          symbol,
          positionIdx, // Hedge mode: 1=Long, 2=Short
          stopLoss: calculatedSlPrice.toFixed(pricePrecision),
        });
        this.addLog("success", "SL Set", `${symbol} ${side} SL=${calculatedSlPrice.toFixed(2)} (${slPercent}% from entry)`);
      } catch (slError: any) {
        this.addLog("error", "SL Failed", slError.message);
      }

      // Place TP as limit order on the order book (if TP price provided)
      if (takeProfitPrice) {
        try {
          const tpSide = side === "LONG" ? "Sell" : "Buy";
          await this.client.placeOrder({
            symbol,
            side: tpSide,
            orderType: "Limit",
            qty: roundedSize.toFixed(countDecimals(qtyStep)),
            price: takeProfitPrice.toFixed(pricePrecision),
            positionIdx, // Hedge mode: 1=Long, 2=Short
            reduceOnly: true,
          });
          this.addLog("success", "TP Limit Order", `${symbol} ${side} TP limit @ ${takeProfitPrice.toFixed(2)}`);
        } catch (tpError: any) {
          this.addLog("error", "TP Order Failed", tpError.message);
        }
      }
    } catch (error: any) {
      this.addLog("error", "Entry Failed", `${symbol} - ${error.message}`);

      // Record the failure
      await storage.createBybitMirrorPosition({
        asterPositionId,
        symbol,
        side,
        size: size.toString(),
        entryPrice: entryPrice.toString(),
        status: "failed",
        errorMessage: error.message,
      });
    }
  }

  /**
   * Mirror a DCA (Dollar Cost Average) entry - adding to an existing position
   */
  async mirrorDca(params: MirrorDcaParams): Promise<void> {
    if (!this.isEnabled() || !this.client) {
      return;
    }

    const {
      asterPositionId,
      symbol,
      side,
      additionalSize,
      dcaPrice,
      newTotalSize,
      newAvgEntry,
    } = params;

    this.addLog("info", "DCA Started", `${side} ${symbol} +${additionalSize.toFixed(4)} @ ${dcaPrice.toFixed(2)}`);

    try {
      // Get instrument info for precision
      const instrumentInfo = await this.client.getInstrumentInfo(symbol);
      const qtyStep = parseFloat(instrumentInfo.qtyStep);
      const minQty = parseFloat(instrumentInfo.minOrderQty);

      // Calculate adjusted size based on multiplier
      const multiplier = this.getPositionSizeMultiplier();
      const adjustedSize = additionalSize * multiplier;

      // Round size to valid step
      let roundedSize = Math.floor(adjustedSize / qtyStep) * qtyStep;
      if (roundedSize < minQty) {
        this.addLog("warning", "DCA Size Adjusted", `Size ${roundedSize.toFixed(4)} below minimum ${minQty}, using minimum`);
        roundedSize = minQty;
      }

      // Place the DCA order (same direction as existing position)
      const orderSide = side === "LONG" ? "Buy" : "Sell";
      const positionIdx = side === "LONG" ? 1 : 2; // Hedge mode

      const orderResult = await this.client.placeOrder({
        symbol,
        side: orderSide,
        orderType: "Market",
        qty: roundedSize.toFixed(countDecimals(qtyStep)),
        positionIdx,
      });

      this.addLog("success", "DCA Executed", `${side} ${symbol} +${roundedSize.toFixed(4)} orderId=${orderResult.orderId}`);

      // Update mirror position record with new size
      const mirrorPosition = await storage.getBybitMirrorPositionByAsterId(asterPositionId);
      if (mirrorPosition && mirrorPosition.size) {
        const currentMirrorSize = parseFloat(mirrorPosition.size);
        const newMirrorSize = currentMirrorSize + roundedSize;
        await storage.updateBybitMirrorPositionByAsterId(asterPositionId, {
          size: newMirrorSize.toString(),
          entryPrice: newAvgEntry.toString(), // Update to new average entry
        });
      }

      // Update TP/SL on Bybit after DCA
      // Small delay to ensure order is filled
      await new Promise((resolve) => setTimeout(resolve, 500));

      const tickSize = parseFloat(instrumentInfo.tickSize);
      const pricePrecision = countDecimals(tickSize);

      // Get updated Bybit position for new entry and size (hedge mode: filter by side)
      const bybitPositions = await this.client.getPositions(symbol);
      const bybitSide = side === "LONG" ? "Buy" : "Sell";
      const bybitPosition = bybitPositions.find(p =>
        p.symbol === symbol && parseFloat(p.size) > 0 && p.side === bybitSide
      );

      if (bybitPosition) {
        const bybitEntryPrice = parseFloat(bybitPosition.avgPrice || bybitPosition.entryPrice || newAvgEntry.toString());
        const bybitSize = parseFloat(bybitPosition.size);

        // Calculate 4% SL from new entry price (always, regardless of AsterDex SL)
        const slPercent = this.getFixedSlPercent();
        const calculatedSlPrice = side === "LONG"
          ? bybitEntryPrice * (1 - slPercent / 100)
          : bybitEntryPrice * (1 + slPercent / 100);

        // Set SL using trading stop (hedge mode)
        try {
          await this.client.setTradingStop({
            symbol,
            positionIdx, // Hedge mode: 1=Long, 2=Short
            stopLoss: calculatedSlPrice.toFixed(pricePrecision),
          });
          this.addLog("success", "DCA SL Updated", `${symbol} SL=${calculatedSlPrice.toFixed(2)} (${slPercent}%)`);
        } catch (slError: any) {
          this.addLog("warning", "DCA SL Warning", `${symbol} - ${slError.message}`);
        }

        // Cancel existing TP limit orders and place new one with updated size
        if (params.takeProfitPrice) {
          try {
            const openOrders = await this.client.getOpenOrders(symbol);
            const tpSide = side === "LONG" ? "Sell" : "Buy";
            const existingTpOrders = openOrders.filter(o =>
              o.symbol === symbol &&
              o.side === tpSide &&
              o.orderType === "Limit" &&
              o.reduceOnly === true
            );
            for (const order of existingTpOrders) {
              await this.client.cancelOrder(symbol, order.orderId);
            }

            // Place new TP limit order with full position size (hedge mode)
            await this.client.placeOrder({
              symbol,
              side: tpSide,
              orderType: "Limit",
              qty: bybitSize.toFixed(countDecimals(qtyStep)),
              price: params.takeProfitPrice.toFixed(pricePrecision),
              positionIdx, // Hedge mode: 1=Long, 2=Short
              reduceOnly: true,
            });
            this.addLog("success", "DCA TP Updated", `${symbol} TP limit @ ${params.takeProfitPrice.toFixed(2)}`);
          } catch (tpError: any) {
            this.addLog("warning", "DCA TP Warning", `${symbol} - ${tpError.message}`);
          }
        }
      }
    } catch (error: any) {
      this.addLog("error", "DCA Failed", `${symbol} - ${error.message}`);
    }
  }

  /**
   * Mirror TP/SL orders for an existing position
   * Note: SL is always 4% from Bybit position entry (ignores AsterDex SL)
   * TP is placed as limit order on the book
   */
  async mirrorTpSlOrders(params: MirrorTpSlParams): Promise<void> {
    if (!this.isEnabled() || !this.client) {
      return;
    }

    const { asterPositionId, symbol, positionSide, quantity, takeProfitPrice } = params;

    this.addLog("info", "Setting TP/SL", `${symbol} ${positionSide} TP=${takeProfitPrice.toFixed(2)}`);

    // Hedge mode: positionIdx 1=Long, 2=Short
    const positionIdx = positionSide === "LONG" ? 1 : 2;

    try {
      // Check if there's an open position on Bybit for this symbol (hedge mode: filter by side)
      const bybitPositions = await this.client.getPositions(symbol);
      const bybitSide = positionSide === "LONG" ? "Buy" : "Sell";
      const bybitPosition = bybitPositions.find(p =>
        p.symbol === symbol && parseFloat(p.size) > 0 && p.side === bybitSide
      );

      if (!bybitPosition) {
        this.addLog("warning", "TP/SL Skipped", `No open Bybit position for ${symbol}`);
        return;
      }

      // Get instrument info for precision
      const instrumentInfo = await this.client.getInstrumentInfo(symbol);
      const tickSize = parseFloat(instrumentInfo.tickSize);
      const qtyStep = parseFloat(instrumentInfo.qtyStep);
      const pricePrecision = countDecimals(tickSize);
      const bybitEntryPrice = parseFloat(bybitPosition.avgPrice || bybitPosition.entryPrice || "0");
      const bybitSize = parseFloat(bybitPosition.size);

      // Calculate 4% SL from Bybit position's entry price (always, regardless of AsterDex SL)
      const slPercent = this.getFixedSlPercent();
      const calculatedSlPrice = positionSide === "LONG"
        ? bybitEntryPrice * (1 - slPercent / 100)
        : bybitEntryPrice * (1 + slPercent / 100);

      // Set SL using trading stop (conditional order, hedge mode)
      try {
        await this.client.setTradingStop({
          symbol,
          positionIdx, // Hedge mode: 1=Long, 2=Short
          stopLoss: calculatedSlPrice.toFixed(pricePrecision),
        });
        this.addLog("success", "SL Updated", `${symbol} ${positionSide} SL=${calculatedSlPrice.toFixed(2)} (${slPercent}%)`);
      } catch (slError: any) {
        this.addLog("error", "SL Failed", `${symbol} - ${slError.message}`);
      }

      // Cancel existing TP limit orders for this position before placing new one
      try {
        const openOrders = await this.client.getOpenOrders(symbol);
        const tpSide = positionSide === "LONG" ? "Sell" : "Buy";
        const existingTpOrders = openOrders.filter(o =>
          o.symbol === symbol &&
          o.side === tpSide &&
          o.orderType === "Limit" &&
          o.reduceOnly === true
        );
        for (const order of existingTpOrders) {
          await this.client.cancelOrder(symbol, order.orderId);
          this.addLog("info", "TP Cancelled", `${symbol} old TP order ${order.orderId}`);
        }
      } catch (cancelError: any) {
        // Ignore cancel errors
      }

      // Place TP as limit order on the order book (hedge mode)
      try {
        const tpSide = positionSide === "LONG" ? "Sell" : "Buy";
        await this.client.placeOrder({
          symbol,
          side: tpSide,
          orderType: "Limit",
          qty: bybitSize.toFixed(countDecimals(qtyStep)),
          price: takeProfitPrice.toFixed(pricePrecision),
          positionIdx, // Hedge mode: 1=Long, 2=Short
          reduceOnly: true,
        });
        this.addLog("success", "TP Limit Order", `${symbol} ${positionSide} TP limit @ ${takeProfitPrice.toFixed(2)}`);
      } catch (tpError: any) {
        this.addLog("error", "TP Order Failed", `${symbol} - ${tpError.message}`);
      }

      // Update mirror position record if it exists
      const mirrorPosition = await storage.getBybitMirrorPositionByAsterId(asterPositionId);
      if (mirrorPosition) {
        await storage.updateBybitMirrorPositionByAsterId(asterPositionId, {
          bybitTpOrderId: "set",
          bybitSlOrderId: "set",
        });
      }

      this.addLog("success", "TP/SL Updated", `${symbol} TP=${takeProfitPrice.toFixed(2)}, SL=${calculatedSlPrice.toFixed(2)} (${slPercent}%)`);
    } catch (error: any) {
      this.addLog("error", "TP/SL Failed", `${symbol} - ${error.message}`);
    }
  }

  /**
   * Sync all existing AsterDex positions to Bybit (for initial setup)
   * @param positions - Array of positions to sync
   * @param forceSync - If true, sync even if position appears to be already mirrored
   */
  async syncExistingPositions(positions: Array<{
    id: string;
    symbol: string;
    side: "LONG" | "SHORT";
    currentSize: string;
    entryPrice: string;
    leverage: number;
    takeProfitPrice?: string;
    stopLossPrice?: string;
  }>, forceSync: boolean = false): Promise<{ synced: number; failed: number; skipped: number }> {
    if (!this.isEnabled() || !this.client) {
      this.addLog("warning", "Sync Skipped", "Mirror service not enabled");
      return { synced: 0, failed: 0, skipped: 0 };
    }

    this.addLog("info", "Sync Started", `Syncing ${positions.length} existing positions to Bybit${forceSync ? ' (FORCE)' : ''}`);

    let synced = 0;
    let failed = 0;
    let skipped = 0;

    for (const position of positions) {
      this.addLog("info", "Processing", `${position.symbol} ${position.side} size=${position.currentSize} entry=${position.entryPrice}`);

      try {
        // Check if already mirrored (skip check if forceSync)
        if (!forceSync) {
          const existing = await storage.getBybitMirrorPositionByAsterId(position.id);
          if (existing && existing.status === "open") {
            this.addLog("info", "Sync Skipped", `${position.symbol} ${position.side} already mirrored`);
            skipped++;
            continue;
          }
        }

        this.addLog("info", "Mirroring", `${position.symbol} ${position.side} - calling mirrorEntry...`);

        // Mirror the position
        await this.mirrorEntry({
          asterPositionId: position.id,
          symbol: position.symbol,
          side: position.side,
          size: parseFloat(position.currentSize),
          entryPrice: parseFloat(position.entryPrice),
          leverage: position.leverage,
          marginType: "isolated",
          takeProfitPrice: position.takeProfitPrice ? parseFloat(position.takeProfitPrice) : undefined,
          stopLossPrice: position.stopLossPrice ? parseFloat(position.stopLossPrice) : undefined,
        });

        synced++;
        this.addLog("success", "Position Synced", `${position.symbol} ${position.side}`);
      } catch (error: any) {
        this.addLog("error", "Sync Failed", `${position.symbol} ${position.side} - ${error.message}`);
        failed++;
      }
    }

    this.addLog("success", "Sync Complete", `Synced ${synced} positions, ${failed} failed, ${skipped} skipped`);
    return { synced, failed, skipped };
  }

  /**
   * Mirror a position close to Bybit
   */
  async mirrorClose(params: MirrorCloseParams): Promise<void> {
    if (!this.isEnabled() || !this.client) {
      return;
    }

    const { asterPositionId, symbol, side, reason } = params;

    this.addLog("info", "Close Started", `${symbol} ${side} reason=${reason}`);

    try {
      // Get mirror position
      const mirrorPosition = await storage.getBybitMirrorPositionByAsterId(asterPositionId);
      if (!mirrorPosition) {
        this.addLog("warning", "Close Skipped", `No mirror position found for ${asterPositionId}`);
        return;
      }

      if (mirrorPosition.status !== "open") {
        this.addLog("info", "Close Skipped", `Mirror position already ${mirrorPosition.status}`);
        return;
      }

      // Get current Bybit position to check size (hedge mode: filter by side)
      const bybitPositions = await this.client.getPositions(symbol);
      const bybitSide = side === "LONG" ? "Buy" : "Sell";
      const bybitPosition = bybitPositions.find(
        (p) => p.symbol === symbol && parseFloat(p.size) > 0 && p.side === bybitSide
      );

      if (!bybitPosition || parseFloat(bybitPosition.size) === 0) {
        this.addLog("info", "Position Already Closed", `${symbol} ${side} was closed by TP/SL on Bybit`);
        // Update record as closed (was closed by TP/SL on Bybit)
        await storage.updateBybitMirrorPositionByAsterId(asterPositionId, {
          status: "closed",
        });
        return;
      }

      // Close the position using reduce-only order (hedge mode)
      const closeSide = side === "LONG" ? "Sell" : "Buy";
      const positionIdx = side === "LONG" ? 1 : 2; // Hedge mode: 1=Long, 2=Short
      const closeResult = await this.client.placeOrder({
        symbol,
        side: closeSide,
        orderType: "Market",
        qty: bybitPosition.size,
        positionIdx, // Hedge mode
        reduceOnly: true,
      });

      this.addLog("success", "Position Closed", `${symbol} ${side} size=${bybitPosition.size} orderId=${closeResult.orderId}`);

      // Update mirror position record
      await storage.updateBybitMirrorPositionByAsterId(asterPositionId, {
        status: "closed",
      });
    } catch (error: any) {
      this.addLog("error", "Close Failed", `${symbol} - ${error.message}`);

      // Still mark as closed to prevent retry loops
      await storage.updateBybitMirrorPositionByAsterId(asterPositionId, {
        status: "failed",
        errorMessage: `Close failed: ${error.message}`,
      });
    }
  }
}

/**
 * Count decimal places in a number
 */
function countDecimals(value: number): number {
  if (Math.floor(value) === value) return 0;
  const str = value.toString();
  if (str.includes("e-")) {
    return parseInt(str.split("e-")[1], 10);
  }
  return str.split(".")[1]?.length || 0;
}

// Export singleton instance
export const bybitMirrorService = new BybitMirrorService();
