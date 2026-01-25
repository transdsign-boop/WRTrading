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
          this.addLog("success", "Service Initialized", "Connected to Bybit successfully");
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

      // Setup position settings
      try {
        await this.client.setLeverage(symbol, leverage);
        this.addLog("info", "Leverage Set", `${symbol} leverage set to ${leverage}x`);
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

      // Place the order
      // Use one-way mode (positionIdx: 0) which is the default for most accounts
      // Hedge mode would use positionIdx 1=Buy/Long, 2=Sell/Short
      const orderSide = side === "LONG" ? "Buy" : "Sell";

      const orderResult = await this.client.placeOrder({
        symbol,
        side: orderSide,
        orderType: "Market",
        qty: roundedSize.toFixed(countDecimals(qtyStep)),
        positionIdx: 0, // One-way mode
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

      // Set TP/SL if provided
      if (takeProfitPrice || stopLossPrice) {
        // Small delay to ensure position is open
        await new Promise((resolve) => setTimeout(resolve, 500));

        try {
          await this.client.setTradingStop({
            symbol,
            positionIdx: 0, // One-way mode
            takeProfit: takeProfitPrice?.toFixed(countDecimals(parseFloat(instrumentInfo.tickSize))),
            stopLoss: stopLossPrice?.toFixed(countDecimals(parseFloat(instrumentInfo.tickSize))),
          });

          this.addLog("success", "TP/SL Set", `${symbol} TP=${takeProfitPrice || 'none'}, SL=${stopLossPrice || 'none'}`);
        } catch (tpslError: any) {
          this.addLog("error", "TP/SL Failed", tpslError.message);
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
   * Mirror TP/SL orders for an existing position
   */
  async mirrorTpSlOrders(params: MirrorTpSlParams): Promise<void> {
    if (!this.isEnabled() || !this.client) {
      return;
    }

    const { asterPositionId, symbol, positionSide, quantity, takeProfitPrice, stopLossPrice } = params;

    this.addLog("info", "Setting TP/SL", `${symbol} TP=${takeProfitPrice.toFixed(2)}, SL=${stopLossPrice.toFixed(2)}`);

    try {
      // Check if there's an open position on Bybit for this symbol
      const bybitPositions = await this.client.getPositions(symbol);
      const bybitPosition = bybitPositions.find(p =>
        p.symbol === symbol && parseFloat(p.size) > 0
      );

      if (!bybitPosition) {
        this.addLog("warning", "TP/SL Skipped", `No open Bybit position for ${symbol}`);
        return;
      }

      // Get instrument info for precision
      const instrumentInfo = await this.client.getInstrumentInfo(symbol);
      const tickSize = parseFloat(instrumentInfo.tickSize);

      await this.client.setTradingStop({
        symbol,
        positionIdx: 0, // One-way mode
        takeProfit: takeProfitPrice.toFixed(countDecimals(tickSize)),
        stopLoss: stopLossPrice.toFixed(countDecimals(tickSize)),
      });

      // Update mirror position record if it exists
      const mirrorPosition = await storage.getBybitMirrorPositionByAsterId(asterPositionId);
      if (mirrorPosition) {
        await storage.updateBybitMirrorPositionByAsterId(asterPositionId, {
          bybitTpOrderId: "set",
          bybitSlOrderId: "set",
        });
      }

      this.addLog("success", "TP/SL Updated", `${symbol} TP=${takeProfitPrice.toFixed(2)}, SL=${stopLossPrice.toFixed(2)}`);
    } catch (error: any) {
      this.addLog("error", "TP/SL Failed", `${symbol} - ${error.message}`);
    }
  }

  /**
   * Sync all existing AsterDex positions to Bybit (for initial setup)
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
  }>): Promise<{ synced: number; failed: number }> {
    if (!this.isEnabled() || !this.client) {
      this.addLog("warning", "Sync Skipped", "Mirror service not enabled");
      return { synced: 0, failed: 0 };
    }

    this.addLog("info", "Sync Started", `Syncing ${positions.length} existing positions to Bybit`);

    let synced = 0;
    let failed = 0;

    for (const position of positions) {
      try {
        // Check if already mirrored
        const existing = await storage.getBybitMirrorPositionByAsterId(position.id);
        if (existing && existing.status === "open") {
          this.addLog("info", "Sync Skipped", `${position.symbol} already mirrored`);
          continue;
        }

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
      } catch (error: any) {
        this.addLog("error", "Sync Failed", `${position.symbol} - ${error.message}`);
        failed++;
      }
    }

    this.addLog("success", "Sync Complete", `Synced ${synced} positions, ${failed} failed`);
    return { synced, failed };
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

      // Get current Bybit position to check size (one-way mode uses positionIdx 0)
      const bybitPositions = await this.client.getPositions(symbol);
      const bybitPosition = bybitPositions.find(
        (p) => p.symbol === symbol && (p.positionIdx === 0 ||
          (side === "LONG" && parseFloat(p.size) > 0) ||
          (side === "SHORT" && parseFloat(p.size) > 0))
      );

      if (!bybitPosition || parseFloat(bybitPosition.size) === 0) {
        this.addLog("info", "Position Already Closed", `${symbol} was closed by TP/SL on Bybit`);
        // Update record as closed (was closed by TP/SL on Bybit)
        await storage.updateBybitMirrorPositionByAsterId(asterPositionId, {
          status: "closed",
        });
        return;
      }

      // Close the position using reduce-only order
      const closeSide = side === "LONG" ? "Sell" : "Buy";
      const closeResult = await this.client.placeOrder({
        symbol,
        side: closeSide,
        orderType: "Market",
        qty: bybitPosition.size,
        positionIdx: 0, // One-way mode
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
