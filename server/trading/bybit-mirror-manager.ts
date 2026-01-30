import crypto from "crypto";
import { BybitClient } from "../bybit-client";
import { storage } from "../storage";
import { signalGenerator } from "./signal-generator";
import type { BybitMirrorConfig, BybitCredential, BybitMirrorLog, LiquidationEvent, AssetStrategyConfig } from "@shared/schema";
import type { TradingSignal } from "./types";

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
  asterAccountBalance?: number; // Aster account balance for proportional sizing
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
  leverage: number;
  takeProfitPrice?: number;
  stopLossPrice?: number;
  asterAccountBalance?: number; // Aster account balance for proportional sizing
}

interface MirrorTpSlParams {
  asterPositionId: string;
  symbol: string;
  positionSide: "LONG" | "SHORT";
  quantity: number;
  takeProfitPrice: number;
  stopLossPrice: number;
}

interface MirrorInstance {
  bybitCredentialId: string;
  credentialName: string;
  client: BybitClient;
  config: BybitMirrorConfig;
  credential: BybitCredential;
  isConnected: boolean;
}

interface MirrorStatus {
  bybitCredentialId: string;
  credentialName: string;
  enabled: boolean;
  connected: boolean;
  demo: boolean;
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

/**
 * Manager class that handles multiple Bybit mirror instances
 */
class BybitMirrorManager {
  private instances: Map<string, MirrorInstance> = new Map();
  private initialized = false;
  private tpReconciliationInterval: NodeJS.Timeout | null = null;

  // Independent trading state
  private independentCooldowns: Map<string, Map<string, number>> = new Map(); // credentialId -> symbol -> timestamp
  private independentProcessingLocks: Map<string, Set<string>> = new Map(); // credentialId -> Set<symbol>
  private readonly INDEPENDENT_COOLDOWN_MS = 60000; // 1 minute cooldown between independent entries on same symbol

  /**
   * Add a log entry for a specific credential
   */
  private async addLog(
    bybitCredentialId: string,
    type: MirrorLogEntry["type"],
    action: string,
    details: string
  ): Promise<void> {
    console.log(`[BybitMirror:${bybitCredentialId.substring(0, 8)}] ${type.toUpperCase()}: ${action} - ${details}`);
    try {
      await storage.createBybitMirrorLog({
        bybitCredentialId,
        type,
        action,
        details,
      });
    } catch (error) {
      console.error("[BybitMirror] Failed to save log:", error);
    }
  }

  /**
   * Get logs for a specific credential
   */
  async getLogs(bybitCredentialId: string, limit = 50): Promise<BybitMirrorLog[]> {
    return storage.getBybitMirrorLogs(bybitCredentialId, limit);
  }

  /**
   * Clear logs for a specific credential (or all)
   */
  async clearLogs(bybitCredentialId?: string): Promise<void> {
    await storage.clearBybitMirrorLogs(bybitCredentialId);
  }

  /**
   * Initialize all Bybit credentials and their mirror instances
   */
  async initializeAll(): Promise<void> {
    console.log("[BybitMirrorManager] Initializing all instances...");

    try {
      const credentials = await storage.getBybitCredentials();

      for (const credential of credentials) {
        if (credential.isActive) {
          await this.initializeInstance(credential.id);
        }
      }

      this.initialized = true;
      console.log(`[BybitMirrorManager] Initialized ${this.instances.size} instance(s)`);

      // Start TP reconciliation interval if any instances are enabled
      if (this.getEnabledInstances().length > 0) {
        this.startTpReconciliationInterval();
      }
    } catch (error: any) {
      console.error("[BybitMirrorManager] Initialization error:", error.message);
      this.initialized = true;
    }
  }

  /**
   * Initialize a single instance for a specific credential
   */
  async initializeInstance(bybitCredentialId: string): Promise<void> {
    try {
      const credential = await storage.getBybitCredential(bybitCredentialId);
      if (!credential) {
        console.log(`[BybitMirrorManager] Credential ${bybitCredentialId} not found`);
        return;
      }

      if (!credential.isActive) {
        console.log(`[BybitMirrorManager] Credential ${credential.name} is inactive, skipping`);
        return;
      }

      const config = await storage.getBybitMirrorConfig(bybitCredentialId);
      if (!config) {
        // Create default config if none exists
        await storage.upsertBybitMirrorConfig(bybitCredentialId, {
          enabled: false,
          positionSizeMultiplier: "1.00",
          fixedSlPercent: "20.00",
        });
        console.log(`[BybitMirrorManager] Created default config for ${credential.name}`);
        return;
      }

      // Create client and test connection
      const client = new BybitClient({
        apiKey: credential.apiKey,
        apiSecret: credential.apiSecret,
        testnet: credential.testnet,
        demo: credential.demo,
      });

      let isConnected = false;
      if (config.enabled) {
        try {
          // Force time sync before first API call to prevent timestamp errors
          await client.forceTimeSync();
          await client.getAccountInfo();
          isConnected = true;
          await this.addLog(bybitCredentialId, "success", "Connected", `${credential.name} connected to Bybit`);
        } catch (error: any) {
          await this.addLog(bybitCredentialId, "error", "Connection Failed", error.message);
        }
      } else {
        await this.addLog(bybitCredentialId, "info", "Disabled", `${credential.name} mirroring is disabled`);
      }

      // Store instance
      this.instances.set(bybitCredentialId, {
        bybitCredentialId,
        credentialName: credential.name,
        client,
        config,
        credential,
        isConnected,
      });

      console.log(`[BybitMirrorManager] Instance ready: ${credential.name} (enabled=${config.enabled}, connected=${isConnected})`);
    } catch (error: any) {
      console.error(`[BybitMirrorManager] Failed to initialize instance ${bybitCredentialId}:`, error.message);
    }
  }

  /**
   * Reinitialize a specific instance (after config change)
   */
  async reinitializeInstance(bybitCredentialId: string): Promise<void> {
    this.instances.delete(bybitCredentialId);
    await this.initializeInstance(bybitCredentialId);

    // Manage TP reconciliation interval based on enabled instances
    const enabledCount = this.getEnabledInstances().length;
    if (enabledCount > 0 && !this.tpReconciliationInterval) {
      this.startTpReconciliationInterval();
    } else if (enabledCount === 0 && this.tpReconciliationInterval) {
      this.stopTpReconciliationInterval();
    }
  }

  /**
   * Remove an instance
   */
  removeInstance(bybitCredentialId: string): void {
    this.instances.delete(bybitCredentialId);
    console.log(`[BybitMirrorManager] Removed instance ${bybitCredentialId}`);
  }

  /**
   * Get all enabled and connected instances
   */
  getEnabledInstances(): MirrorInstance[] {
    return Array.from(this.instances.values()).filter(
      (instance) => instance.config.enabled && instance.isConnected
    );
  }

  /**
   * Get instance by credential ID
   */
  getInstance(bybitCredentialId: string): MirrorInstance | undefined {
    return this.instances.get(bybitCredentialId);
  }

  /**
   * Get status for all instances (or specific one)
   */
  getStatus(bybitCredentialId?: string): MirrorStatus[] {
    if (bybitCredentialId) {
      const instance = this.instances.get(bybitCredentialId);
      if (!instance) return [];
      return [{
        bybitCredentialId: instance.bybitCredentialId,
        credentialName: instance.credentialName,
        enabled: instance.config.enabled,
        connected: instance.isConnected,
        demo: instance.credential.demo,
      }];
    }

    return Array.from(this.instances.values()).map((instance) => ({
      bybitCredentialId: instance.bybitCredentialId,
      credentialName: instance.credentialName,
      enabled: instance.config.enabled,
      connected: instance.isConnected,
      demo: instance.credential.demo,
    }));
  }

  /**
   * Check if any mirroring is enabled
   */
  isAnyEnabled(): boolean {
    return this.getEnabledInstances().length > 0;
  }

  /**
   * Mirror a new position entry to all enabled Bybit accounts
   */
  async mirrorEntry(params: MirrorEntryParams): Promise<void> {
    const enabledInstances = this.getEnabledInstances();
    if (enabledInstances.length === 0) return;

    // Mirror to all enabled instances in parallel
    await Promise.all(
      enabledInstances.map((instance) =>
        this.mirrorEntryToInstance(instance, params).catch((err) => {
          console.error(`[BybitMirror:${instance.credentialName}] Entry failed:`, err.message);
        })
      )
    );
  }

  /**
   * Mirror entry to a specific instance
   */
  private async mirrorEntryToInstance(instance: MirrorInstance, params: MirrorEntryParams): Promise<void> {
    const { bybitCredentialId, credentialName, client, config } = instance;
    const { asterPositionId, symbol, side, size, entryPrice, marginType, takeProfitPrice, asterAccountBalance } = params;

    await this.addLog(bybitCredentialId, "info", "Entry Started", `${side} ${symbol} size=${size} @ ${entryPrice}`);

    // Force time sync before placing orders to avoid timestamp errors
    try {
      await client.forceTimeSync();
    } catch (e) {
      // Continue even if sync fails - the regular sync may still work
    }

    try {
      // Check if Bybit already has a position for this symbol/side
      // (prevents double entries if independent trading already opened one)
      const existingPositions = await client.getPositions(symbol);
      const expectedSide = side === "LONG" ? "Buy" : "Sell";
      const existingPos = existingPositions.find(p => p.symbol === symbol && p.side === expectedSide);
      if (existingPos) {
        await this.addLog(bybitCredentialId, "info", "Entry Skipped",
          `${side} ${symbol}: Bybit already has position (size=${existingPos.size}), skipping mirror entry`);
        return;
      }

      // Calculate position size using proportional sizing (same % of account as Aster)
      // Use NON-LEVERAGED margin to calculate the percentage (divide notional by leverage)
      let adjustedSize: number;
      const { leverage: asterLeverage } = params;
      const bybitLeverage = (config as any).leverage || 1; // Get Bybit leverage from config

      if (asterAccountBalance && asterAccountBalance > 0) {
        // Get Bybit account balance
        const bybitAccountInfo = await client.getAccountInfo();
        const bybitBalance = parseFloat(bybitAccountInfo.totalWalletBalance);

        // Calculate the actual margin used on Aster (notional / leverage = margin)
        const asterPositionNotional = size * entryPrice;
        const asterMarginUsed = asterPositionNotional / asterLeverage; // Non-leveraged margin
        const asterPositionPercent = (asterMarginUsed / asterAccountBalance) * 100;

        // Apply the same percentage to Bybit account
        // With Bybit leverage, the position size = (margin * bybitLeverage) / entryPrice
        const bybitMargin = (asterPositionPercent / 100) * bybitBalance;
        const bybitNotional = bybitMargin * bybitLeverage;
        adjustedSize = bybitNotional / entryPrice;

        await this.addLog(
          bybitCredentialId,
          "info",
          "Proportional Sizing",
          `Aster: $${asterMarginUsed.toFixed(2)} margin (${asterPositionPercent.toFixed(2)}%, ${asterLeverage}x) → Bybit: $${bybitMargin.toFixed(2)} margin × ${bybitLeverage}x = $${bybitNotional.toFixed(2)} notional`
        );
      } else {
        // Fallback to multiplier if no Aster balance provided
        const multiplier = parseFloat(config.positionSizeMultiplier || "1.00");
        adjustedSize = size * multiplier;
        await this.addLog(bybitCredentialId, "warning", "Fallback Sizing", `No Aster balance provided, using multiplier ${multiplier}x`);
      }

      // Get instrument info for precision
      const instrumentInfo = await client.getInstrumentInfo(symbol);
      const qtyStep = parseFloat(instrumentInfo.qtyStep);
      const minQty = parseFloat(instrumentInfo.minOrderQty);

      // Round size to valid step
      let roundedSize = Math.floor(adjustedSize / qtyStep) * qtyStep;
      if (roundedSize < minQty) {
        await this.addLog(bybitCredentialId, "warning", "Size Adjusted", `Size ${roundedSize.toFixed(4)} below minimum ${minQty}`);
        roundedSize = minQty;
      }

      // Setup position settings - use leverage from config
      try {
        await client.setLeverage(symbol, bybitLeverage);
      } catch (e: any) {
        await this.addLog(bybitCredentialId, "warning", "Leverage Warning", e.message);
      }

      try {
        const bybitMarginType = marginType === "isolated" ? "ISOLATED" : "CROSS";
        await client.setMarginType(symbol, bybitMarginType);
      } catch (e: any) {
        await this.addLog(bybitCredentialId, "warning", "Margin Type Warning", e.message);
      }

      // Place the order using hedge mode
      const orderSide = side === "LONG" ? "Buy" : "Sell";
      const positionIdx = side === "LONG" ? 1 : 2;

      const orderResult = await client.placeOrder({
        symbol,
        side: orderSide,
        orderType: "Market",
        qty: roundedSize.toFixed(countDecimals(qtyStep)),
        positionIdx,
      });

      await this.addLog(bybitCredentialId, "success", "Order Placed", `${side} ${symbol} qty=${roundedSize.toFixed(4)}`);

      // Create mirror position record for THIS credential
      await storage.createBybitMirrorPosition({
        bybitCredentialId,
        asterPositionId,
        bybitOrderId: orderResult.orderId,
        symbol,
        side,
        size: roundedSize.toString(),
        entryPrice: entryPrice.toString(),
        status: "open",
      });

      // Set SL using this account's fixed SL percent
      await new Promise((resolve) => setTimeout(resolve, 500));
      const tickSize = parseFloat(instrumentInfo.tickSize);
      const pricePrecision = countDecimals(tickSize);
      const slPercent = parseFloat(config.fixedSlPercent || "20.00");
      const calculatedSlPrice = side === "LONG"
        ? entryPrice * (1 - slPercent / 100)
        : entryPrice * (1 + slPercent / 100);

      try {
        await client.setTradingStop({
          symbol,
          positionIdx,
          stopLoss: calculatedSlPrice.toFixed(pricePrecision),
        });
        await this.addLog(bybitCredentialId, "success", "SL Set", `${symbol} SL=${calculatedSlPrice.toFixed(2)} (${slPercent}%)`);
      } catch (slError: any) {
        await this.addLog(bybitCredentialId, "error", "SL Failed", slError.message);
      }

      // NOTE: TP is NOT placed on initial entry because we don't know Bybit's actual fill price yet.
      // The reconciliation process (runs every 60s) will set TP correctly using Bybit's actual entry price
      // and Aster's TP percentage. This ensures TP is always based on Bybit's real entry.
      await this.addLog(bybitCredentialId, "info", "TP Deferred", `${symbol} ${side} - TP will be set by reconciliation using Bybit's fill price`);
    } catch (error: any) {
      await this.addLog(bybitCredentialId, "error", "Entry Failed", `${symbol} - ${error.message}`);
      await storage.createBybitMirrorPosition({
        bybitCredentialId,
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
   * Mirror a DCA entry to all enabled accounts
   */
  async mirrorDca(params: MirrorDcaParams): Promise<void> {
    const enabledInstances = this.getEnabledInstances();
    if (enabledInstances.length === 0) return;

    await Promise.all(
      enabledInstances.map((instance) =>
        this.mirrorDcaToInstance(instance, params).catch((err) => {
          console.error(`[BybitMirror:${instance.credentialName}] DCA failed:`, err.message);
        })
      )
    );
  }

  private async mirrorDcaToInstance(instance: MirrorInstance, params: MirrorDcaParams): Promise<void> {
    const { bybitCredentialId, client, config } = instance;
    const { asterPositionId, symbol, side, additionalSize, dcaPrice, newAvgEntry, asterAccountBalance } = params;

    await this.addLog(bybitCredentialId, "info", "DCA Started", `${side} ${symbol} +${additionalSize.toFixed(4)} @ ${dcaPrice.toFixed(2)}`);

    // Force time sync before placing orders
    try {
      await client.forceTimeSync();
    } catch (e) {
      // Continue even if sync fails
    }

    try {
      // Check if Bybit actually has a position for this symbol/side
      // If not (e.g. stopped out due to tighter SL), open a fresh entry instead of DCA
      const bybitPositions = await client.getPositions(symbol);
      const expectedSide = side === "LONG" ? "Buy" : "Sell";
      const existingBybitPos = bybitPositions.find(
        p => p.symbol === symbol && p.side === expectedSide
      );

      if (!existingBybitPos) {
        await this.addLog(bybitCredentialId, "warning", "DCA→New Entry",
          `${side} ${symbol}: No Bybit position found (likely stopped out). Opening fresh entry instead.`
        );
        console.log(`[BybitMirror:${instance.credentialName}] ${symbol} ${side}: No Bybit position found during DCA. Redirecting to new entry.`);

        // Close stale mirror position DB record if it exists
        const staleMirrorPos = await storage.getBybitMirrorPositionByAsterId(bybitCredentialId, asterPositionId);
        if (staleMirrorPos && staleMirrorPos.status === "open") {
          await storage.updateBybitMirrorPosition(staleMirrorPos.id, {
            status: "closed",
          });
          console.log(`[BybitMirror:${instance.credentialName}] Closed stale mirror record for ${symbol} ${side}`);
        }

        // Open a fresh entry position on Bybit with full Aster position size for proportional sizing
        await this.mirrorEntryToInstance(instance, {
          asterPositionId,
          symbol,
          side,
          size: params.newTotalSize,
          entryPrice: dcaPrice,
          leverage: params.leverage,
          marginType: "isolated",
          takeProfitPrice: params.takeProfitPrice,
          stopLossPrice: params.stopLossPrice,
          asterAccountBalance,
        });

        return; // Skip normal DCA flow
      }

      const instrumentInfo = await client.getInstrumentInfo(symbol);
      const qtyStep = parseFloat(instrumentInfo.qtyStep);
      const minQty = parseFloat(instrumentInfo.minOrderQty);
      const tickSize = parseFloat(instrumentInfo.tickSize);
      const pricePrecision = countDecimals(tickSize);

      // Calculate DCA size using proportional sizing (non-leveraged margin)
      let adjustedSize: number;
      const { leverage: asterLeverage } = params;
      const bybitLeverage = (config as any).leverage || 1;

      if (asterAccountBalance && asterAccountBalance > 0) {
        // Get Bybit account balance
        const bybitAccountInfo = await client.getAccountInfo();
        const bybitBalance = parseFloat(bybitAccountInfo.totalWalletBalance);

        // Calculate the actual margin used for this DCA (notional / leverage)
        const asterDcaNotional = additionalSize * dcaPrice;
        const asterDcaMargin = asterDcaNotional / asterLeverage; // Non-leveraged margin
        const asterDcaPercent = (asterDcaMargin / asterAccountBalance) * 100;

        // Apply the same percentage to Bybit account with Bybit's leverage
        const bybitDcaMargin = (asterDcaPercent / 100) * bybitBalance;
        const bybitDcaNotional = bybitDcaMargin * bybitLeverage;
        adjustedSize = bybitDcaNotional / dcaPrice;

        await this.addLog(
          bybitCredentialId,
          "info",
          "DCA Proportional",
          `Aster DCA: $${asterDcaMargin.toFixed(2)} margin (${asterDcaPercent.toFixed(2)}%, ${asterLeverage}x) → Bybit: $${bybitDcaMargin.toFixed(2)} × ${bybitLeverage}x`
        );
      } else {
        // Fallback to multiplier
        const multiplier = parseFloat(config.positionSizeMultiplier || "1.00");
        adjustedSize = additionalSize * multiplier;
      }

      let roundedSize = Math.floor(adjustedSize / qtyStep) * qtyStep;
      if (roundedSize < minQty) roundedSize = minQty;

      const orderSide = side === "LONG" ? "Buy" : "Sell";
      const positionIdx = side === "LONG" ? 1 : 2;

      const orderResult = await client.placeOrder({
        symbol,
        side: orderSide,
        orderType: "Market",
        qty: roundedSize.toFixed(countDecimals(qtyStep)),
        positionIdx,
      });

      await this.addLog(bybitCredentialId, "success", "DCA Order Placed", `${side} ${symbol} +${roundedSize.toFixed(4)}`);

      // Update mirror position
      const mirrorPos = await storage.getBybitMirrorPositionByAsterId(bybitCredentialId, asterPositionId);
      if (mirrorPos) {
        const newSize = parseFloat(mirrorPos.size || "0") + roundedSize;
        await storage.updateBybitMirrorPosition(mirrorPos.id, {
          size: newSize.toString(),
          entryPrice: newAvgEntry.toString(),
        });
      }

      // Update SL based on new average entry
      const slPercent = parseFloat(config.fixedSlPercent || "20.00");
      const calculatedSlPrice = side === "LONG"
        ? newAvgEntry * (1 - slPercent / 100)
        : newAvgEntry * (1 + slPercent / 100);

      try {
        await client.setTradingStop({
          symbol,
          positionIdx,
          stopLoss: calculatedSlPrice.toFixed(pricePrecision),
        });
        await this.addLog(bybitCredentialId, "success", "SL Updated", `${symbol} SL=${calculatedSlPrice.toFixed(2)}`);
      } catch (slError: any) {
        await this.addLog(bybitCredentialId, "error", "SL Update Failed", slError.message);
      }
    } catch (error: any) {
      await this.addLog(bybitCredentialId, "error", "DCA Failed", `${symbol} - ${error.message}`);
    }
  }

  /**
   * Mirror TP/SL orders to all enabled accounts
   */
  async mirrorTpSlOrders(params: MirrorTpSlParams): Promise<void> {
    const enabledInstances = this.getEnabledInstances();
    if (enabledInstances.length === 0) return;

    await Promise.all(
      enabledInstances.map((instance) =>
        this.mirrorTpSlToInstance(instance, params).catch((err) => {
          console.error(`[BybitMirror:${instance.credentialName}] TP/SL failed:`, err.message);
        })
      )
    );
  }

  private async mirrorTpSlToInstance(instance: MirrorInstance, params: MirrorTpSlParams): Promise<void> {
    const { bybitCredentialId, client, config } = instance;
    const { asterPositionId, symbol, positionSide, quantity, takeProfitPrice, stopLossPrice } = params;

    try {
      const mirrorPos = await storage.getBybitMirrorPositionByAsterId(bybitCredentialId, asterPositionId);
      if (!mirrorPos || mirrorPos.status !== "open") return;

      const instrumentInfo = await client.getInstrumentInfo(symbol);
      const qtyStep = parseFloat(instrumentInfo.qtyStep);
      const tickSize = parseFloat(instrumentInfo.tickSize);
      const pricePrecision = countDecimals(tickSize);

      const positionIdx = positionSide === "LONG" ? 1 : 2;
      const mirrorQty = parseFloat(mirrorPos.size || "0");

      // Get Bybit's actual position entry price from exchange
      const bybitPositions = await client.getPositions(symbol);
      const bybitSide = positionSide === "LONG" ? "Buy" : "Sell";
      const bybitPosition = bybitPositions.find(p => p.symbol === symbol && p.side === bybitSide && parseFloat(p.size) > 0);
      const bybitEntryPrice = bybitPosition ? parseFloat(bybitPosition.entryPrice) : parseFloat(mirrorPos.entryPrice || "0");

      // Cancel existing TP limit orders
      if (mirrorPos.bybitTpOrderId) {
        try {
          await client.cancelOrder(symbol, mirrorPos.bybitTpOrderId);
        } catch (e) {
          // Ignore cancel errors
        }
      }

      // Use this account's fixed SL percent based on Bybit's entry
      const slPercent = parseFloat(config.fixedSlPercent || "20.00");
      const calculatedSlPrice = positionSide === "LONG"
        ? bybitEntryPrice * (1 - slPercent / 100)
        : bybitEntryPrice * (1 + slPercent / 100);

      // Set SL
      await client.setTradingStop({
        symbol,
        positionIdx,
        stopLoss: calculatedSlPrice.toFixed(pricePrecision),
      });

      // Calculate TP using Aster's TP percentage but applied to Bybit's entry
      let tpOrderId: string | undefined;
      if (takeProfitPrice > 0) {
        // Get Aster position to calculate TP percentage
        const asterPosition = await storage.getPosition(asterPositionId);
        if (asterPosition) {
          const asterEntry = parseFloat(asterPosition.entryPrice);
          const asterTp = parseFloat(asterPosition.takeProfitPrice);
          if (asterEntry > 0 && asterTp > 0) {
            // Calculate TP percentage from Aster
            const tpPercent = Math.abs((asterTp - asterEntry) / asterEntry) * 100;
            // Apply to Bybit's entry
            const bybitTpPrice = positionSide === "LONG"
              ? bybitEntryPrice * (1 + tpPercent / 100)
              : bybitEntryPrice * (1 - tpPercent / 100);

            const tpSide = positionSide === "LONG" ? "Sell" : "Buy";
            const tpResult = await client.placeOrder({
              symbol,
              side: tpSide,
              orderType: "Limit",
              qty: mirrorQty.toFixed(countDecimals(qtyStep)),
              price: bybitTpPrice.toFixed(pricePrecision),
              positionIdx,
              reduceOnly: true,
            });
            tpOrderId = tpResult.orderId;

            await this.addLog(bybitCredentialId, "success", "TP/SL Updated", `${symbol} TP=$${bybitTpPrice.toFixed(2)} (${tpPercent.toFixed(2)}% from entry $${bybitEntryPrice.toFixed(2)}) SL=$${calculatedSlPrice.toFixed(2)}`);
          }
        }
      }

      await storage.updateBybitMirrorPosition(mirrorPos.id, {
        bybitTpOrderId: tpOrderId,
      });
    } catch (error: any) {
      // Ignore "not modified" error (34040) - means value was already set correctly
      if (error.message?.includes("34040")) {
        console.log(`[BybitMirror] ${symbol} TP/SL already set correctly (not modified)`);
      } else {
        await this.addLog(bybitCredentialId, "error", "TP/SL Failed", `${symbol} - ${error.message}`);
      }
    }
  }

  /**
   * Mirror position close to all accounts that have this position
   */
  async mirrorClose(params: MirrorCloseParams): Promise<void> {
    const { asterPositionId, symbol, side, reason } = params;

    // Find all mirror positions for this Aster position across all credentials
    const allMirrorPositions = await storage.getBybitMirrorPositions(undefined, "open");
    const matchingPositions = allMirrorPositions.filter(
      (p) => p.asterPositionId === asterPositionId
    );

    await Promise.all(
      matchingPositions.map(async (mirrorPos) => {
        const instance = this.instances.get(mirrorPos.bybitCredentialId);
        if (!instance || !instance.isConnected) return;

        await this.mirrorCloseToInstance(instance, mirrorPos, params);
      })
    );
  }

  private async mirrorCloseToInstance(
    instance: MirrorInstance,
    mirrorPos: any,
    params: MirrorCloseParams
  ): Promise<void> {
    const { bybitCredentialId, client } = instance;
    const { symbol, side, reason } = params;

    await this.addLog(bybitCredentialId, "info", "Close Started", `${side} ${symbol} reason=${reason}`);

    try {
      const instrumentInfo = await client.getInstrumentInfo(symbol);
      const qtyStep = parseFloat(instrumentInfo.qtyStep);

      const closeSide = side === "LONG" ? "Sell" : "Buy";
      const positionIdx = side === "LONG" ? 1 : 2;
      const closeQty = parseFloat(mirrorPos.size || "0");

      // Cancel any open TP orders first
      if (mirrorPos.bybitTpOrderId) {
        try {
          await client.cancelOrder(symbol, mirrorPos.bybitTpOrderId);
        } catch (e) {
          // Ignore
        }
      }

      // Close the position
      await client.placeOrder({
        symbol,
        side: closeSide,
        orderType: "Market",
        qty: closeQty.toFixed(countDecimals(qtyStep)),
        positionIdx,
        reduceOnly: true,
      });

      await storage.updateBybitMirrorPosition(mirrorPos.id, {
        status: "closed",
      });

      await this.addLog(bybitCredentialId, "success", "Position Closed", `${side} ${symbol} qty=${closeQty.toFixed(4)}`);
    } catch (error: any) {
      await this.addLog(bybitCredentialId, "error", "Close Failed", `${symbol} - ${error.message}`);
      await storage.updateBybitMirrorPosition(mirrorPos.id, {
        status: "failed",
        errorMessage: `Close failed: ${error.message}`,
      });
    }
  }

  /**
   * Sync existing positions to a specific Bybit account
   */
  async syncExistingPositions(
    bybitCredentialId: string,
    positions: Array<{
      id: string;
      symbol: string;
      side: "LONG" | "SHORT";
      currentSize: string;
      entryPrice: string;
      leverage: number;
      takeProfitPrice?: string;
      stopLossPrice?: string;
    }>,
    forceSync: boolean = false,
    asterAccountBalance?: number
  ): Promise<{ synced: number; failed: number; skipped: number }> {
    const instance = this.instances.get(bybitCredentialId);
    if (!instance || !instance.config.enabled || !instance.isConnected) {
      await this.addLog(bybitCredentialId, "warning", "Sync Skipped", "Mirror service not enabled or connected");
      return { synced: 0, failed: 0, skipped: 0 };
    }

    const { client, config, credentialName } = instance;
    await this.addLog(bybitCredentialId, "info", "Sync Started", `Syncing ${positions.length} positions to ${credentialName}${forceSync ? ' (FORCE)' : ''}`);

    let synced = 0;
    let failed = 0;
    let skipped = 0;

    for (const position of positions) {
      await this.addLog(bybitCredentialId, "info", "Processing", `${position.symbol} ${position.side} size=${position.currentSize} entry=${position.entryPrice}`);

      try {
        // Check if already mirrored (skip check if forceSync)
        if (!forceSync) {
          const existing = await storage.getBybitMirrorPositionByAsterId(bybitCredentialId, position.id);
          if (existing && existing.status === "open") {
            await this.addLog(bybitCredentialId, "info", "Sync Skipped", `${position.symbol} ${position.side} already mirrored`);
            skipped++;
            continue;
          }
        }

        await this.addLog(bybitCredentialId, "info", "Mirroring", `${position.symbol} ${position.side} - calling mirrorEntry...`);

        // Mirror the position to this instance only
        await this.mirrorEntryToInstance(instance, {
          asterPositionId: position.id,
          symbol: position.symbol,
          side: position.side,
          size: parseFloat(position.currentSize),
          entryPrice: parseFloat(position.entryPrice),
          leverage: position.leverage,
          marginType: "isolated",
          takeProfitPrice: position.takeProfitPrice ? parseFloat(position.takeProfitPrice) : undefined,
          asterAccountBalance,
          stopLossPrice: position.stopLossPrice ? parseFloat(position.stopLossPrice) : undefined,
        });

        synced++;
        await this.addLog(bybitCredentialId, "success", "Position Synced", `${position.symbol} ${position.side}`);
      } catch (error: any) {
        await this.addLog(bybitCredentialId, "error", "Sync Failed", `${position.symbol} ${position.side} - ${error.message}`);
        failed++;
      }
    }

    await this.addLog(bybitCredentialId, "success", "Sync Complete", `Synced ${synced} positions, ${failed} failed, ${skipped} skipped`);
    return { synced, failed, skipped };
  }

  /**
   * Update all open positions' stop losses for a specific credential
   * Called when the fixed SL percent setting is changed
   */
  async updateAllStopLosses(bybitCredentialId: string, newSlPercent: number): Promise<{ updated: number; failed: number }> {
    const instance = this.instances.get(bybitCredentialId);
    if (!instance || !instance.config.enabled || !instance.isConnected) {
      await this.addLog(bybitCredentialId, "warning", "SL Update Skipped", "Mirror service not enabled or connected");
      return { updated: 0, failed: 0 };
    }

    const { client, credentialName } = instance;
    await this.addLog(bybitCredentialId, "info", "SL Update Started", `Updating all positions to ${newSlPercent}% SL`);

    // Force time sync
    try {
      await client.forceTimeSync();
    } catch (e) {
      // Continue even if sync fails
    }

    let updated = 0;
    let failed = 0;

    try {
      // Get all open Bybit positions
      const positions = await client.getPositions();

      if (positions.length === 0) {
        await this.addLog(bybitCredentialId, "info", "SL Update Complete", "No open positions to update");
        return { updated: 0, failed: 0 };
      }

      for (const position of positions) {
        try {
          const symbol = position.symbol;
          const side = position.side === "Buy" ? "LONG" : "SHORT";
          const entryPrice = parseFloat(position.entryPrice);
          const positionIdx = position.positionIdx || (side === "LONG" ? 1 : 2);

          console.log(`[BybitMirror] SL Update for ${symbol} ${side}: entryPrice=${entryPrice}, positionIdx=${positionIdx}`);

          if (!entryPrice || entryPrice <= 0) {
            await this.addLog(bybitCredentialId, "warning", "SL Update Skipped", `${symbol} ${side} - No valid entry price`);
            continue;
          }

          // Get instrument info for price precision
          const instrumentInfo = await client.getInstrumentInfo(symbol);
          const tickSize = parseFloat(instrumentInfo.tickSize);
          const pricePrecision = countDecimals(tickSize);

          // Calculate new SL price based on entry and new SL percent
          const newSlPrice = side === "LONG"
            ? entryPrice * (1 - newSlPercent / 100)
            : entryPrice * (1 + newSlPercent / 100);

          const formattedSlPrice = newSlPrice.toFixed(pricePrecision);
          console.log(`[BybitMirror] Setting SL for ${symbol}: price=${formattedSlPrice}, positionIdx=${positionIdx}`);

          // Update the stop loss
          await client.setTradingStop({
            symbol,
            positionIdx,
            stopLoss: formattedSlPrice,
          });

          await this.addLog(
            bybitCredentialId,
            "success",
            "SL Updated",
            `${symbol} ${side} SL=${newSlPrice.toFixed(pricePrecision)} (${newSlPercent}% from entry $${entryPrice.toFixed(2)})`
          );
          updated++;

          // Small delay between updates to avoid rate limits
          await new Promise((resolve) => setTimeout(resolve, 200));
        } catch (error: any) {
          await this.addLog(bybitCredentialId, "error", "SL Update Failed", `${position.symbol} - ${error.message}`);
          failed++;
        }
      }

      await this.addLog(
        bybitCredentialId,
        "success",
        "SL Update Complete",
        `Updated ${updated} positions, ${failed} failed`
      );
    } catch (error: any) {
      await this.addLog(bybitCredentialId, "error", "SL Update Error", error.message);
    }

    return { updated, failed };
  }

  /**
   * Reconcile TP orders for all enabled instances
   * Checks that each Bybit position has a TP order matching the Aster position's TP
   */
  async reconcileTpOrders(): Promise<void> {
    const enabledInstances = this.getEnabledInstances();
    console.log(`\n🔄 ===== BYBIT MIRROR TP/SL RECONCILIATION =====`);
    console.log(`   Found ${enabledInstances.length} enabled Bybit instance(s)`);

    if (enabledInstances.length === 0) {
      console.log(`   No enabled instances, skipping reconciliation`);
      return;
    }

    for (const instance of enabledInstances) {
      try {
        console.log(`   📍 Processing: ${instance.credentialName} (${instance.bybitCredentialId.slice(0, 8)})`);
        await this.reconcileTpOrdersForInstance(instance);
      } catch (error: any) {
        console.error(`[BybitMirror:${instance.credentialName}] TP reconciliation error:`, error.message);
      }
    }

    console.log(`🔄 ===== BYBIT MIRROR RECONCILIATION COMPLETE =====\n`);
  }

  /**
   * Reconcile TP and SL orders for a specific instance
   * Ensures ALL Bybit positions have proper TP and SL orders
   */
  private async reconcileTpOrdersForInstance(instance: MirrorInstance): Promise<void> {
    const { bybitCredentialId, client, credentialName, config } = instance;
    const fixedSlPercent = parseFloat(config.fixedSlPercent || "20.00");

    console.log(`   [${credentialName}] Starting reconciliation (SL=${fixedSlPercent}%)`);

    try {
      // Force time sync
      await client.forceTimeSync();

      // Get all open Bybit positions
      const bybitPositions = await client.getPositions();
      console.log(`   [${credentialName}] Found ${bybitPositions.length} position(s)`);
      if (bybitPositions.length === 0) {
        console.log(`   [${credentialName}] No positions, skipping`);
        return;
      }

      // Get all mirror position records for this credential
      const mirrorPositions = await storage.getBybitMirrorPositions(bybitCredentialId, "open");

      let tpFixed = 0;
      let slFixed = 0;
      let checked = 0;

      for (const bybitPos of bybitPositions) {
        const symbol = bybitPos.symbol;
        const side = bybitPos.side === "Buy" ? "LONG" : "SHORT";
        const positionIdx = bybitPos.positionIdx || (side === "LONG" ? 1 : 2);
        const positionSize = parseFloat(bybitPos.size);
        const entryPrice = parseFloat(bybitPos.entryPrice);
        const currentSl = parseFloat(bybitPos.stopLoss || "0");

        if (positionSize <= 0 || entryPrice <= 0) continue;

        checked++;

        // Get instrument info for precision
        const instrumentInfo = await client.getInstrumentInfo(symbol);
        const tickSize = parseFloat(instrumentInfo.tickSize);
        const qtyStep = parseFloat(instrumentInfo.qtyStep);
        const pricePrecision = countDecimals(tickSize);
        const qtyPrecision = countDecimals(qtyStep);

        // Calculate expected SL based on fixed SL percent
        const expectedSlPrice = side === "LONG"
          ? entryPrice * (1 - fixedSlPercent / 100)
          : entryPrice * (1 + fixedSlPercent / 100);

        // Check if SL needs to be set/updated (within 1% tolerance)
        const slNeedsUpdate = currentSl <= 0 ||
          Math.abs(currentSl - expectedSlPrice) / expectedSlPrice > 0.01;

        if (slNeedsUpdate) {
          try {
            await client.setTradingStop({
              symbol,
              positionIdx,
              stopLoss: expectedSlPrice.toFixed(pricePrecision),
            });
            await this.addLog(
              bybitCredentialId,
              "success",
              "SL Restored",
              `${symbol} ${side} SL @ ${expectedSlPrice.toFixed(pricePrecision)} (${fixedSlPercent}%)`
            );
            slFixed++;
          } catch (error: any) {
            // Ignore "not modified" error (34040) - means value was already set correctly
            if (!error.message?.includes("34040")) {
              await this.addLog(bybitCredentialId, "error", "SL Restore Failed", `${symbol} ${side} - ${error.message}`);
            }
          }
          await new Promise((resolve) => setTimeout(resolve, 200));
        }

        // Find the mirror position record to get Aster TP percentage
        const mirrorPos = mirrorPositions.find(
          (m) => m.symbol === symbol && m.side === side
        );

        let asterTpPercent: number | null = null;
        let asterTpPrice: number | null = null;
        let asterEntryPrice: number | null = null;
        if (mirrorPos) {
          const asterPosition = await storage.getPosition(mirrorPos.asterPositionId);
          if (asterPosition && asterPosition.status === "OPEN") {
            asterTpPrice = parseFloat(asterPosition.takeProfitPrice);
            asterEntryPrice = parseFloat(asterPosition.entryPrice);
            // Calculate TP percentage from Aster's entry to TP
            if (asterEntryPrice > 0 && asterTpPrice > 0) {
              asterTpPercent = Math.abs((asterTpPrice - asterEntryPrice) / asterEntryPrice) * 100;
            }
          }
        }

        // If no Aster TP percentage, log and skip TP check for this position
        if (!asterTpPercent || asterTpPercent <= 0) {
          console.log(`   [${credentialName}] ${symbol} ${side}: No Aster TP found (mirrorPos=${!!mirrorPos}), skipping TP placement`);
          continue;
        }

        // Calculate Bybit TP based on Bybit's entry price using Aster's TP percentage
        // For LONG: TP is above entry, For SHORT: TP is below entry
        const bybitTpPrice = side === "LONG"
          ? entryPrice * (1 + asterTpPercent / 100)
          : entryPrice * (1 - asterTpPercent / 100);

        // Get open orders for this specific symbol
        const openOrders = await client.getOpenOrders(symbol);

        // Check if there's a TP limit order for this position
        const tpOrderSide = side === "LONG" ? "Sell" : "Buy";
        const existingTpOrder = openOrders.find(
          (o) =>
            o.side === tpOrderSide &&
            o.orderType === "Limit" &&
            parseFloat(o.qty) > 0
        );

        let needsNewTp = false;

        console.log(`   [${credentialName}] ${symbol} ${side}: Aster TP%=${asterTpPercent.toFixed(2)}%, Bybit entry=$${entryPrice.toFixed(4)} → Bybit TP=$${bybitTpPrice.toFixed(4)}`);

        if (existingTpOrder) {
          // TP order exists - check if price matches (within 0.5% tolerance)
          const existingTpPrice = parseFloat(existingTpOrder.price);
          const priceDiff = Math.abs(existingTpPrice - bybitTpPrice) / bybitTpPrice;
          console.log(`   [${credentialName}] ${symbol} ${side}: Existing TP @ $${existingTpPrice}, diff=${(priceDiff * 100).toFixed(2)}%`);
          if (priceDiff < 0.005) {
            // Price is close enough, no action needed
            console.log(`   [${credentialName}] ${symbol} ${side}: TP OK (within tolerance)`);
            continue;
          }
          // Price mismatch - cancel and recreate
          console.log(`   [${credentialName}] ${symbol} ${side}: TP price mismatch, recreating...`);
          try {
            await client.cancelOrder(symbol, existingTpOrder.orderId);
            await this.addLog(bybitCredentialId, "info", "TP Cancelled", `${symbol} ${side} - Updating to ${asterTpPercent.toFixed(2)}% from Bybit entry`);
            needsNewTp = true;
          } catch (e) {
            // Ignore cancel errors
          }
        } else {
          console.log(`   [${credentialName}] ${symbol} ${side}: No TP order found, will create one`);
          needsNewTp = true;
        }

        if (needsNewTp) {
          try {
            const tpQty = positionSize.toFixed(qtyPrecision);
            const tpPrice = bybitTpPrice.toFixed(pricePrecision);

            await client.placeOrder({
              symbol,
              side: tpOrderSide,
              orderType: "Limit",
              qty: tpQty,
              price: tpPrice,
              positionIdx,
              reduceOnly: true,
            });

            await this.addLog(
              bybitCredentialId,
              "success",
              "TP Set",
              `${symbol} ${side} TP @ ${tpPrice} (${asterTpPercent.toFixed(2)}% from Bybit entry $${entryPrice.toFixed(2)})`
            );
            tpFixed++;

            await new Promise((resolve) => setTimeout(resolve, 200));
          } catch (error: any) {
            await this.addLog(bybitCredentialId, "error", "TP Set Failed", `${symbol} ${side} - ${error.message}`);
          }
        }
      }

      if (tpFixed > 0 || slFixed > 0) {
        console.log(`[BybitMirror:${credentialName}] TP/SL reconciliation: checked ${checked}, TP fixed ${tpFixed}, SL fixed ${slFixed}`);
      }
    } catch (error: any) {
      console.error(`[BybitMirror:${credentialName}] TP/SL reconciliation error:`, error.message);
    }
  }

  /**
   * Start the TP reconciliation interval
   */
  startTpReconciliationInterval(): void {
    if (this.tpReconciliationInterval) {
      return; // Already running
    }

    // Run every 60 seconds
    const INTERVAL_MS = 60 * 1000;

    console.log("[BybitMirrorManager] Starting TP reconciliation interval (every 60s)");

    this.tpReconciliationInterval = setInterval(async () => {
      try {
        await this.reconcileTpOrders();
      } catch (error: any) {
        console.error("[BybitMirrorManager] TP reconciliation interval error:", error.message);
      }
    }, INTERVAL_MS);

    // Also run immediately on start
    this.reconcileTpOrders().catch((err) => {
      console.error("[BybitMirrorManager] Initial TP reconciliation error:", err.message);
    });
  }

  // =========================================================================
  // INDEPENDENT BYBIT TRADING
  // Allows Bybit accounts to open positions from liquidation signals
  // independently of Aster (e.g., when Aster is at max positions)
  // =========================================================================

  /**
   * Process a liquidation signal independently for all enabled Bybit instances.
   * This allows Bybit to open positions even when Aster doesn't trade.
   * Uses the same strategy config and rules as Aster.
   */
  async processLiquidationSignal(liquidation: LiquidationEvent, asterCredentialId: string): Promise<void> {
    const enabledInstances = this.getEnabledInstances();
    if (enabledInstances.length === 0) return;

    const symbol = liquidation.pair;

    // Get strategy config from the Aster credential
    const strategyConfig = await storage.getAssetStrategyConfig(symbol, asterCredentialId);
    if (!strategyConfig || !strategyConfig.enabled) return;

    // Get Aster trading config for position limits and direction mode
    const tradingConfig = await storage.getTradingConfig(asterCredentialId);

    // Process for each enabled instance (fire and forget)
    for (const instance of enabledInstances) {
      this.processLiquidationForInstance(instance, liquidation, strategyConfig, tradingConfig).catch(err => {
        console.error(`[BybitMirror:${instance.credentialName}] Independent signal error for ${symbol}:`, err.message);
      });
    }
  }

  /**
   * Evaluate a liquidation signal for a specific Bybit instance and open a position if appropriate.
   */
  private async processLiquidationForInstance(
    instance: MirrorInstance,
    liquidation: LiquidationEvent,
    strategyConfig: AssetStrategyConfig,
    tradingConfig: any
  ): Promise<void> {
    const { bybitCredentialId, credentialName, client, config } = instance;
    const symbol = liquidation.pair;

    // Check processing lock (prevent concurrent processing of same symbol)
    if (!this.independentProcessingLocks.has(bybitCredentialId)) {
      this.independentProcessingLocks.set(bybitCredentialId, new Set());
    }
    const locks = this.independentProcessingLocks.get(bybitCredentialId)!;
    if (locks.has(symbol)) {
      return;
    }
    locks.add(symbol);

    try {
      // Check cooldown
      const cooldowns = this.independentCooldowns.get(bybitCredentialId) || new Map();
      const lastEntry = cooldowns.get(symbol);
      if (lastEntry && Date.now() - lastEntry < this.INDEPENDENT_COOLDOWN_MS) {
        return;
      }

      // Force time sync
      try {
        await client.forceTimeSync();
      } catch (e) {}

      // Get Bybit account balance
      const bybitAccountInfo = await client.getAccountInfo();
      const bybitBalance = parseFloat(bybitAccountInfo.totalWalletBalance);
      if (bybitBalance <= 0) return;

      // Generate signal using Bybit's own balance and the Aster strategy config
      const signal = await signalGenerator.generateSignal(
        liquidation,
        strategyConfig,
        bybitBalance,
        bybitBalance
      );

      if (!signal) return; // Below percentile threshold

      // Check position direction mode (same rule as Aster)
      const positionDirectionMode = tradingConfig?.positionDirectionMode ?? "both";
      if (positionDirectionMode === "long_only" && signal.side === "SHORT") return;
      if (positionDirectionMode === "short_only" && signal.side === "LONG") return;

      // Check if Bybit already has a position for this symbol+side
      const bybitPositions = await client.getPositions(symbol);
      const expectedSide = signal.side === "LONG" ? "Buy" : "Sell";
      const existingPos = bybitPositions.find(p => p.symbol === symbol && p.side === expectedSide);
      if (existingPos) {
        // Already has position - skip (DCA handled by mirror DCA flow)
        return;
      }

      // Check max concurrent positions (same rule as Aster)
      const maxPositions = tradingConfig?.maxConcurrentPositions ?? 5;
      const allBybitPositions = await client.getPositions();
      const uniqueSymbols = new Set(allBybitPositions.map(p => p.symbol));
      if (uniqueSymbols.size >= maxPositions && !uniqueSymbols.has(symbol)) {
        console.log(`[BybitMirror:${credentialName}] ${symbol}: Max positions reached (${uniqueSymbols.size}/${maxPositions}), skipping independent entry`);
        return;
      }

      // All checks passed - open independent position
      console.log(`[BybitMirror:${credentialName}] ${symbol} ${signal.side}: Opening independent position from liquidation signal (P${signal.percentile})`);
      await this.openIndependentPosition(instance, signal, strategyConfig);

      // Record cooldown
      if (!this.independentCooldowns.has(bybitCredentialId)) {
        this.independentCooldowns.set(bybitCredentialId, new Map());
      }
      this.independentCooldowns.get(bybitCredentialId)!.set(symbol, Date.now());
    } finally {
      locks.delete(symbol);
    }
  }

  /**
   * Open a position on Bybit independently (not mirroring Aster).
   * Sets TP and SL directly since there's no Aster position to reference.
   */
  private async openIndependentPosition(
    instance: MirrorInstance,
    signal: TradingSignal,
    strategyConfig: AssetStrategyConfig
  ): Promise<void> {
    const { bybitCredentialId, credentialName, client, config } = instance;
    const { symbol, side, entryPrice } = signal;
    const bybitLeverage = (config as any).leverage || 1;
    const strategyLeverage = signal.leverage || 1;

    await this.addLog(bybitCredentialId, "info", "Independent Entry",
      `${side} ${symbol} @ $${entryPrice} (P${signal.percentile})`);

    try {
      // Calculate position size adjusted for Bybit's own leverage
      // Signal was generated with strategy config leverage; rescale for Bybit's leverage
      const adjustedNotional = signal.size * bybitLeverage / strategyLeverage;
      const adjustedQty = adjustedNotional / entryPrice;

      // Get instrument info for precision
      const instrumentInfo = await client.getInstrumentInfo(symbol);
      const qtyStep = parseFloat(instrumentInfo.qtyStep);
      const minQty = parseFloat(instrumentInfo.minOrderQty);
      const tickSize = parseFloat(instrumentInfo.tickSize);
      const pricePrecision = countDecimals(tickSize);

      // Round size to valid step
      let roundedSize = Math.floor(adjustedQty / qtyStep) * qtyStep;
      if (roundedSize < minQty) {
        await this.addLog(bybitCredentialId, "warning", "Size Adjusted",
          `Size ${roundedSize.toFixed(4)} below minimum ${minQty}`);
        roundedSize = minQty;
      }

      // Set leverage
      try {
        await client.setLeverage(symbol, bybitLeverage);
      } catch (e: any) {
        await this.addLog(bybitCredentialId, "warning", "Leverage Warning", e.message);
      }

      // Set margin type to isolated
      try {
        await client.setMarginType(symbol, "ISOLATED");
      } catch (e: any) {
        await this.addLog(bybitCredentialId, "warning", "Margin Type Warning", e.message);
      }

      // Place market order (hedge mode)
      const orderSide = side === "LONG" ? "Buy" : "Sell";
      const positionIdx = side === "LONG" ? 1 : 2;

      const orderResult = await client.placeOrder({
        symbol,
        side: orderSide,
        orderType: "Market",
        qty: roundedSize.toFixed(countDecimals(qtyStep)),
        positionIdx,
      });

      await this.addLog(bybitCredentialId, "success", "Independent Order",
        `${side} ${symbol} qty=${roundedSize.toFixed(4)} ($${adjustedNotional.toFixed(2)}) lev=${bybitLeverage}x`);

      // Create mirror position record with independent marker
      const independentId = `bybit-independent-${Date.now()}-${symbol}-${side}`;
      await storage.createBybitMirrorPosition({
        bybitCredentialId,
        asterPositionId: independentId,
        bybitOrderId: orderResult.orderId,
        symbol,
        side,
        size: roundedSize.toString(),
        entryPrice: entryPrice.toString(),
        status: "open",
      });

      // Set SL using config's fixed SL percent
      await new Promise(resolve => setTimeout(resolve, 500));
      const slPercent = parseFloat(config.fixedSlPercent || "20.00");
      const slPrice = side === "LONG"
        ? entryPrice * (1 - slPercent / 100)
        : entryPrice * (1 + slPercent / 100);

      try {
        await client.setTradingStop({
          symbol,
          positionIdx,
          stopLoss: slPrice.toFixed(pricePrecision),
        });
        await this.addLog(bybitCredentialId, "success", "SL Set",
          `${symbol} SL=${slPrice.toFixed(2)} (${slPercent}%)`);
      } catch (slError: any) {
        await this.addLog(bybitCredentialId, "error", "SL Failed", slError.message);
      }

      // Set TP using strategy config's TP percent (applied to entry price)
      const tpPercent = parseFloat(strategyConfig.takeProfitPercent);
      if (tpPercent > 0) {
        const tpPrice = side === "LONG"
          ? entryPrice * (1 + tpPercent / 100)
          : entryPrice * (1 - tpPercent / 100);

        try {
          const tpSide = side === "LONG" ? "Sell" : "Buy";
          await client.placeOrder({
            symbol,
            side: tpSide,
            orderType: "Limit",
            qty: roundedSize.toFixed(countDecimals(qtyStep)),
            price: tpPrice.toFixed(pricePrecision),
            positionIdx,
            reduceOnly: true,
          });
          await this.addLog(bybitCredentialId, "success", "TP Set",
            `${symbol} TP=${tpPrice.toFixed(2)} (${tpPercent}%)`);
        } catch (tpError: any) {
          await this.addLog(bybitCredentialId, "error", "TP Failed", tpError.message);
        }
      }

      await this.addLog(bybitCredentialId, "success", "Independent Entry Complete",
        `${side} ${symbol} opened from liquidation signal`);
    } catch (error: any) {
      await this.addLog(bybitCredentialId, "error", "Independent Entry Failed",
        `${symbol} - ${error.message}`);
    }
  }

  /**
   * Stop the TP reconciliation interval
   */
  stopTpReconciliationInterval(): void {
    if (this.tpReconciliationInterval) {
      clearInterval(this.tpReconciliationInterval);
      this.tpReconciliationInterval = null;
      console.log("[BybitMirrorManager] Stopped TP reconciliation interval");
    }
  }

  /**
   * Stop all instances
   */
  stopAll(): void {
    this.stopTpReconciliationInterval();
    this.instances.clear();
    console.log("[BybitMirrorManager] All instances stopped");
  }
}

// Export singleton manager
export const bybitMirrorManager = new BybitMirrorManager();
