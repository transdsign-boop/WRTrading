import type { TradingSignal, OrderRequest, OrderResult } from "./types";
import type { BybitClient } from "../bybit-client";
import { storage } from "../storage";
import type { InsertTrade } from "@shared/schema";
import { errorLogger } from "../error-logger";

export class OrderExecutor {
  private bybitClient: BybitClient | null = null;
  private credentialId: string | undefined = undefined;
  private retryAttempts = 1;
  private retryDelayMs = 1000;
  private symbolPrecisionCache: Record<string, number> = {};
  private pricePrecisionCache: Record<string, number> = {};
  private priceTickSizeCache: Record<string, number> = {};
  private minQuantityCache: Record<string, number> = {};
  private maxQuantityCache: Record<string, number> = {};
  private minPriceCache: Record<string, number> = {};
  private maxPriceCache: Record<string, number> = {};
  private exchangeInfoFetched = false;

  async setBybitClient(client: BybitClient, credentialId: string): Promise<void> {
    this.bybitClient = client;
    this.credentialId = credentialId;
    await this.fetchExchangeInfo();
  }

  /**
   * Fetch exchange info and cache precision values
   */
  private async fetchExchangeInfo(): Promise<void> {
    if (!this.bybitClient || this.exchangeInfoFetched) {
      return;
    }

    try {
      const exchangeInfo = await this.bybitClient.getExchangeInfo();

      for (const symbol of exchangeInfo.symbols) {
        this.symbolPrecisionCache[symbol.symbol] = symbol.quantityPrecision;
        this.pricePrecisionCache[symbol.symbol] = symbol.pricePrecision;

        const priceFilter = symbol.filters.find(f => f.filterType === 'PRICE_FILTER');
        if (priceFilter?.tickSize) {
          this.priceTickSizeCache[symbol.symbol] = parseFloat(priceFilter.tickSize);
        }
        if (priceFilter?.minPrice) {
          this.minPriceCache[symbol.symbol] = parseFloat(priceFilter.minPrice);
        }
        if (priceFilter?.maxPrice) {
          this.maxPriceCache[symbol.symbol] = parseFloat(priceFilter.maxPrice);
        }

        const lotSizeFilter = symbol.filters.find(f => f.filterType === 'LOT_SIZE');
        if (lotSizeFilter?.minQty) {
          this.minQuantityCache[symbol.symbol] = parseFloat(lotSizeFilter.minQty);
        }
        if (lotSizeFilter?.maxQty) {
          this.maxQuantityCache[symbol.symbol] = parseFloat(lotSizeFilter.maxQty);
        }
      }

      this.exchangeInfoFetched = true;
      console.log(`✅ Loaded precision data for ${Object.keys(this.symbolPrecisionCache).length} symbols`);
    } catch (error: any) {
      console.error('Failed to fetch exchange info:', error.message);
      this.symbolPrecisionCache = {};
      this.pricePrecisionCache = {};
      this.priceTickSizeCache = {};
      this.minQuantityCache = {};
      this.maxQuantityCache = {};
      this.minPriceCache = {};
      this.maxPriceCache = {};
    }
  }

  private getSymbolPrecision(symbol: string): number {
    return this.symbolPrecisionCache[symbol] ?? 5;
  }

  private getPricePrecision(symbol: string): number {
    return this.pricePrecisionCache[symbol] ?? 4;
  }

  /**
   * Round price to valid tick size and cap at min/max limits
   */
  private roundPriceToTickSize(symbol: string, price: number): number {
    const tickSize = this.priceTickSizeCache[symbol];
    const precision = this.getPricePrecision(symbol);
    const minPrice = this.minPriceCache[symbol] ?? 0;
    const maxPrice = this.maxPriceCache[symbol] ?? Infinity;

    let finalPrice = price;

    if (tickSize) {
      finalPrice = Math.round(price / tickSize) * tickSize;
    }

    if (finalPrice < minPrice) {
      console.warn(`⚠️  Price ${finalPrice} below min ${minPrice} for ${symbol}, capping to min`);
      finalPrice = minPrice;
    }
    if (finalPrice > maxPrice) {
      console.warn(`⚠️  Price ${finalPrice} exceeds max ${maxPrice} for ${symbol}, capping to max`);
      finalPrice = maxPrice;
    }

    return parseFloat(finalPrice.toFixed(precision));
  }

  getMinQuantity(symbol: string): number {
    return this.minQuantityCache[symbol] ?? 0;
  }

  getMaxQuantity(symbol: string): number {
    return this.maxQuantityCache[symbol] ?? Infinity;
  }

  /**
   * Execute trading signal - open new position or add to existing
   */
  async executeSignal(
    signal: TradingSignal,
    positionId?: string
  ): Promise<OrderResult> {
    if (!this.bybitClient) {
      return {
        success: false,
        error: "Bybit client not initialized",
        timestamp: new Date()
      };
    }

    try {
      // Verify signal has correct leverage and margin type from current strategy config
      const currentConfig = await storage.getAssetStrategyConfig(signal.symbol, this.credentialId!);
      if (currentConfig) {
        if (signal.leverage !== currentConfig.leverage) {
          console.warn(
            `⚠️  Signal leverage (${signal.leverage}X) differs from current config (${currentConfig.leverage}X). Using current config.`
          );
          signal.leverage = currentConfig.leverage;
        }
        if (signal.marginType !== currentConfig.marginType) {
          console.warn(
            `⚠️  Signal margin type (${signal.marginType}) differs from current config (${currentConfig.marginType}). Using current config.`
          );
          signal.marginType = currentConfig.marginType as "cross" | "isolated";
        }
      }

      // 1. Set leverage and margin type
      await this.setupPositionSettings(
        signal.symbol,
        signal.leverage,
        signal.marginType
      );

      // 2. Calculate quantity in tokens with correct precision
      const precision = this.getSymbolPrecision(signal.symbol);
      let quantity = parseFloat((signal.size / signal.entryPrice).toFixed(precision));

      // Ensure notional value meets minimum after rounding
      const minNotional = 5.1;
      let notional = quantity * signal.entryPrice;

      if (notional < minNotional) {
        const precisionStep = Math.pow(10, -precision);
        while (quantity * signal.entryPrice < minNotional) {
          quantity += precisionStep;
        }
        quantity = parseFloat(quantity.toFixed(precision));
        console.log(`⚠️  Adjusted quantity to ${quantity} to meet $${minNotional} minimum notional (was ${notional.toFixed(2)})`);
      }

      // 3. Determine order side - map to Bybit format
      // For LONG positions: Buy to enter
      // For SHORT positions: Sell to enter
      const bybitSide: "Buy" | "Sell" = signal.side === "LONG" ? "Buy" : "Sell";

      // 4. Hedge mode enabled (Bybit demo uses hedge/both-sides mode)
      const hedgeModeEnabled = true;

      // 5. Determine positionIdx for Bybit
      let positionIdx = 0; // One-way mode
      if (hedgeModeEnabled) {
        positionIdx = signal.side === "LONG" ? 1 : 2;
      }

      // 6. Place market order on Bybit
      const orderResult = await this.placeOrderWithRetry({
        symbol: signal.symbol,
        side: signal.side === "LONG" ? "BUY" : "SELL",
        size: quantity,
        leverage: signal.leverage,
        marginType: signal.marginType,
        orderType: "MARKET",
        positionSide: hedgeModeEnabled ? signal.side : undefined,
      });

      if (!orderResult.success) {
        return orderResult;
      }

      // 7. Set TP/SL via setTradingStop() (only for new positions)
      let tpOrderId: string | undefined;
      let slOrderId: string | undefined;

      if (!positionId) {
        const actualEntryPrice = orderResult.executedPrice ?? signal.entryPrice;

        console.log(`⚡ Setting TP/SL via setTradingStop(): Entry=$${actualEntryPrice.toFixed(4)}`);

        const strategyConfig = await storage.getAssetStrategyConfig(signal.symbol, this.credentialId!);

        if (!strategyConfig) {
          const error = `No strategy config found for ${signal.symbol} - cannot calculate TP/SL.`;
          console.error(`❌ ${error}`);
          errorLogger.logError("TP_SL_CONFIG", error, undefined, signal.symbol, undefined, this.credentialId);
          throw new Error(error);
        }

        if (!strategyConfig.enabled) {
          const error = `Strategy for ${signal.symbol} is disabled - cannot set TP/SL`;
          console.error(`❌ ${error}`);
          errorLogger.logError("TP_SL_CONFIG", error, undefined, signal.symbol, undefined, this.credentialId);
          throw new Error(error);
        }

        const tpPercent = parseFloat(strategyConfig.takeProfitPercent);
        const slPercent = parseFloat(strategyConfig.stopLossPercent);

        let actualTpPrice: number;
        let actualSlPrice: number;

        if (signal.side === "LONG") {
          actualTpPrice = actualEntryPrice * (1 + tpPercent / 100);
          actualSlPrice = actualEntryPrice * (1 - slPercent / 100);
        } else {
          actualTpPrice = actualEntryPrice * (1 - tpPercent / 100);
          actualSlPrice = actualEntryPrice * (1 + slPercent / 100);
        }

        // Round prices to tick size
        actualTpPrice = this.roundPriceToTickSize(signal.symbol, actualTpPrice);
        actualSlPrice = this.roundPriceToTickSize(signal.symbol, actualSlPrice);

        console.log(
          `📊 TP/SL prices: TP=$${actualTpPrice} (${tpPercent}%), SL=$${actualSlPrice} (${slPercent}%)`
        );

        try {
          await this.bybitClient.setTradingStop({
            symbol: signal.symbol,
            positionIdx,
            takeProfit: actualTpPrice.toString(),
            stopLoss: actualSlPrice.toString(),
            tpTriggerBy: "LastPrice",
            slTriggerBy: "LastPrice",
          });

          // Bybit doesn't return order IDs for TP/SL - use sentinel values
          tpOrderId = "active";
          slOrderId = "active";
          console.log(`✅ TP/SL set via setTradingStop()`);
        } catch (error: any) {
          console.error("❌ CRITICAL: Failed to set TP/SL:", error.message);
          errorLogger.logError("ORDER_EXECUTOR", "CRITICAL: Failed to set TP/SL - position unprotected", error.message, signal.symbol, undefined, this.credentialId);
          console.warn("⚠️  Position created WITHOUT TP/SL protection - position monitor will retry");
        }
      }

      // 8. Record trade in database
      const orderSide = signal.side === "LONG" ? "BUY" : "SELL";
      const tradeData: InsertTrade = {
        positionId: positionId ?? null,
        tradeType: positionId ? "DCA" : "ENTRY",
        side: orderSide,
        symbol: signal.symbol,
        price: (orderResult.executedPrice ?? signal.entryPrice).toString(),
        size: (orderResult.executedSize ?? quantity).toString(),
        costUsd: signal.size.toString(),
        leverage: signal.leverage,
        liquidationEventId: signal.liquidationEvent.id,
        exchangeOrderId: orderResult.orderId,
        status: "executed",
      };

      const trade = await storage.createTrade(tradeData, this.credentialId!);

      return {
        ...orderResult,
        tradeId: trade.id,
        takeProfitOrderId: tpOrderId,
        stopLossOrderId: slOrderId,
      };
    } catch (error: any) {
      console.error("Error executing signal:", error);
      errorLogger.logError("ORDER_EXECUTOR", "Error executing signal", error.message, signal?.symbol, undefined, this.credentialId);
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Close position on Bybit
   */
  async closePosition(
    symbol: string,
    side: "LONG" | "SHORT",
    size: number,
    positionId: string,
    closeReason: "TAKE_PROFIT" | "STOP_LOSS" | "MANUAL",
    entryPrice?: number
  ): Promise<OrderResult> {
    if (!this.bybitClient) {
      return {
        success: false,
        error: "Bybit client not initialized",
        timestamp: new Date(),
      };
    }

    try {
      const hedgeModeEnabled = true; // Bybit demo uses hedge/both-sides mode

      // Close position via Bybit
      const precision = this.getSymbolPrecision(symbol);
      const sizeStr = size.toFixed(precision);

      const closeSide: "Buy" | "Sell" = side === "LONG" ? "Sell" : "Buy";
      let positionIdx = 0;
      if (hedgeModeEnabled) {
        positionIdx = side === "LONG" ? 1 : 2;
      }

      const result = await this.bybitClient.placeOrder({
        symbol,
        side: closeSide,
        orderType: "Market",
        qty: sizeStr,
        positionIdx,
        reduceOnly: true,
      });

      // Get fill data from order history
      let executedPrice = 0;
      let executedSize = size;

      // Poll for order fill
      for (let attempt = 1; attempt <= 10; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 500));
        try {
          const orders = await this.bybitClient.getOrderHistory({
            symbol,
            orderId: result.orderId,
            limit: 1,
          });
          if (orders.length > 0 && orders[0].orderStatus === "Filled") {
            executedPrice = parseFloat(orders[0].avgPrice || "0");
            executedSize = parseFloat(orders[0].cumExecQty || sizeStr);
            break;
          }
        } catch {
          // Continue polling
        }
      }

      if (executedPrice === 0) {
        // Use mark price as fallback
        try {
          executedPrice = await this.bybitClient.getMarkPrice(symbol);
        } catch {
          executedPrice = entryPrice ?? 0;
        }
      }

      // Calculate PnL
      let pnl = 0;
      if (entryPrice) {
        if (side === "LONG") {
          pnl = (executedPrice - entryPrice) * executedSize;
        } else {
          pnl = (entryPrice - executedPrice) * executedSize;
        }
      }

      // Record closing trade
      const orderSide = side === "LONG" ? "SELL" : "BUY";
      const tradeData: InsertTrade = {
        positionId,
        tradeType: closeReason,
        side: orderSide,
        symbol,
        price: executedPrice.toString(),
        size: executedSize.toString(),
        costUsd: pnl.toString(),
        exchangeOrderId: result.orderId,
        status: "executed",
      };

      await storage.createTrade(tradeData, this.credentialId!);

      return {
        success: true,
        orderId: result.orderId,
        executedPrice,
        executedSize,
        timestamp: new Date(),
      };
    } catch (error: any) {
      console.error("Error closing position:", error);
      errorLogger.logError("ORDER_EXECUTOR", "Error closing position", error.message, symbol, positionId, this.credentialId);
      return {
        success: false,
        error: error.message,
        timestamp: new Date(),
      };
    }
  }

  /**
   * Place order with retry logic
   */
  private async placeOrderWithRetry(
    request: OrderRequest
  ): Promise<OrderResult> {
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= this.retryAttempts; attempt++) {
      try {
        const result = await this.placeOrder(request);
        return result;
      } catch (error: any) {
        lastError = error;
        console.error(`Order attempt ${attempt}/${this.retryAttempts} failed:`, error.message);

        if (attempt < this.retryAttempts) {
          const delay = this.retryDelayMs * Math.pow(2, attempt - 1);
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }

    return {
      success: false,
      error: `Failed after ${this.retryAttempts} attempts: ${lastError?.message}`,
      timestamp: new Date(),
    };
  }

  /**
   * Place order on Bybit
   */
  private async placeOrder(request: OrderRequest): Promise<OrderResult> {
    if (!this.bybitClient) {
      throw new Error("Bybit client not initialized");
    }

    // Validate parameters
    if (isNaN(request.size) || !isFinite(request.size) || request.size <= 0) {
      throw new Error(`Invalid order size: ${request.size}`);
    }

    // Map order side to Bybit format
    const bybitSide: "Buy" | "Sell" = request.side === "BUY" ? "Buy" : "Sell";

    // Map order type to Bybit format
    const bybitOrderType: "Market" | "Limit" = request.orderType === "MARKET" ? "Market" : "Limit";

    // Map position side to positionIdx (hedge mode: 1=Long, 2=Short)
    const hedgeModeEnabled = true; // Bybit demo uses hedge/both-sides mode
    let positionIdx = 0;
    if (hedgeModeEnabled && request.positionSide) {
      positionIdx = request.positionSide === "LONG" ? 1 : 2;
    }

    const precision = this.getSymbolPrecision(request.symbol);
    const qtyStr = request.size.toFixed(precision);

    const orderParams: any = {
      symbol: request.symbol,
      side: bybitSide,
      orderType: bybitOrderType,
      qty: qtyStr,
      positionIdx,
    };

    if (request.price) {
      orderParams.price = request.price.toString();
    }

    const response = await this.bybitClient.placeOrder(orderParams);

    // Poll for fill data
    console.log(`⏳ Order ${response.orderId} placed, waiting for fill...`);

    for (let attempt = 1; attempt <= 10; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 500));

      try {
        const orders = await this.bybitClient.getOrderHistory({
          symbol: request.symbol,
          orderId: response.orderId,
          limit: 1,
        });

        if (orders.length > 0) {
          const order = orders[0];

          if (order.orderStatus === "Filled") {
            console.log(`✅ Order ${response.orderId} filled: ${order.cumExecQty} @ ${order.avgPrice}`);
            return {
              success: true,
              orderId: response.orderId,
              executedPrice: parseFloat(order.avgPrice),
              executedSize: parseFloat(order.cumExecQty),
              timestamp: new Date(),
            };
          } else if (order.orderStatus === "Cancelled" || order.orderStatus === "Rejected" || order.orderStatus === "Deactivated") {
            const errorMsg = `Order ${order.orderStatus}: ${response.orderId}`;
            errorLogger.logError("ORDER_EXECUTOR", `Order ${order.orderStatus}`, errorMsg, request.symbol, undefined, this.credentialId);
            throw new Error(errorMsg);
          }
        }
      } catch (error: any) {
        if (error.message.includes("Order")) throw error; // Re-throw order status errors
        console.warn(`Attempt ${attempt} to check order status failed:`, error.message);
      }
    }

    // If fill data not found, use response data
    if (response.avgPrice && parseFloat(response.avgPrice) > 0) {
      return {
        success: true,
        orderId: response.orderId,
        executedPrice: parseFloat(response.avgPrice),
        executedSize: parseFloat(response.cumExecQty || qtyStr),
        timestamp: new Date(),
      };
    }

    const timeoutError = `Order ${response.orderId} did not fill within expected time`;
    errorLogger.logError("ORDER_EXECUTOR", "Order fill timeout", timeoutError, request.symbol, undefined, this.credentialId);
    throw new Error(timeoutError);
  }

  /**
   * Setup leverage and margin type for symbol on Bybit
   */
  private async setupPositionSettings(
    symbol: string,
    leverage: number,
    marginType: "cross" | "isolated"
  ): Promise<void> {
    if (!this.bybitClient) {
      throw new Error("Bybit client not initialized");
    }

    console.log(`🔧 Setting ${symbol} to ${leverage}X ${marginType} margin...`);

    try {
      // Set leverage
      await this.bybitClient.setLeverage(symbol, leverage);
      console.log(`   ✅ Leverage set to ${leverage}X`);

      // Set margin type
      const bybitMarginType = marginType === "cross" ? "CROSS" : "ISOLATED";
      await this.bybitClient.setMarginType(symbol, bybitMarginType);
      console.log(`   ✅ Margin type set to ${bybitMarginType}`);

      console.log(`✅ Position settings confirmed: ${symbol} ${leverage}X ${marginType}`);
    } catch (error: any) {
      const errorMsg = error.message?.toLowerCase() || '';
      if (errorMsg.includes('not modified') ||
          errorMsg.includes('110043') ||
          errorMsg.includes('110026') ||
          errorMsg.includes('no need to change') ||
          errorMsg.includes('already set')) {
        console.log(`   ℹ️  Settings already correct: ${symbol} ${leverage}X ${marginType}`);
        return;
      }

      // Bybit demo accounts don't support position settings changes (code 10032)
      // Continue with exchange defaults
      if (errorMsg.includes('10032') || errorMsg.includes('demo trading')) {
        console.log(`   ℹ️  Demo account: skipping position settings for ${symbol}, using exchange defaults`);
        return;
      }

      console.error(`❌ CRITICAL: Failed to set position settings for ${symbol}:`, error.message);
      errorLogger.logError(
        "POSITION_SETTINGS",
        `CRITICAL: Failed to set ${symbol} to ${leverage}X ${marginType}`,
        error.message,
        symbol,
        undefined,
        this.credentialId
      );

      throw new Error(
        `Failed to set position settings for ${symbol} (${leverage}X ${marginType}): ${error.message}`
      );
    }
  }

  /**
   * Get current market price
   */
  async getCurrentPrice(symbol: string): Promise<number | null> {
    if (!this.bybitClient) {
      return null;
    }

    try {
      return await this.bybitClient.getMarkPrice(symbol);
    } catch (error: any) {
      console.error(`Error getting price for ${symbol}:`, error);
      return null;
    }
  }

  /**
   * Get prices for multiple symbols
   */
  async getCurrentPrices(symbols: string[]): Promise<Map<string, number>> {
    const priceMap = new Map<string, number>();

    await Promise.all(
      symbols.map(async (symbol) => {
        const price = await this.getCurrentPrice(symbol);
        if (price !== null) {
          priceMap.set(symbol, price);
        }
      })
    );

    return priceMap;
  }

  /**
   * Set TP/SL for an existing position using Bybit's setTradingStop()
   * This replaces the old placeTpSlOrders / cleanupAndPlaceTpSlOrders methods
   */
  async setTradingStop(
    symbol: string,
    positionSide: "LONG" | "SHORT",
    takeProfitPrice: number,
    stopLossPrice: number
  ): Promise<{
    takeProfitOrderId: string;
    stopLossOrderId: string;
  }> {
    if (!this.bybitClient) {
      throw new Error("Bybit client not initialized");
    }

    // Round prices
    const tpPrice = this.roundPriceToTickSize(symbol, takeProfitPrice);
    const slPrice = this.roundPriceToTickSize(symbol, stopLossPrice);

    // Determine positionIdx (hedge mode: 1=Long, 2=Short)
    const hedgeModeEnabled = true; // Bybit demo uses hedge/both-sides mode
    let positionIdx = 0;
    if (hedgeModeEnabled) {
      positionIdx = positionSide === "LONG" ? 1 : 2;
    }

    console.log(`📝 setTradingStop: ${symbol} ${positionSide} TP=$${tpPrice} SL=$${slPrice}`);

    await this.bybitClient.setTradingStop({
      symbol,
      positionIdx,
      takeProfit: tpPrice.toString(),
      stopLoss: slPrice.toString(),
      tpTriggerBy: "LastPrice",
      slTriggerBy: "LastPrice",
    });

    return {
      takeProfitOrderId: "active",
      stopLossOrderId: "active",
    };
  }

  /**
   * Cancel TP/SL - on Bybit, clear trading stops by setting to "0"
   */
  async cancelTpSlOrders(
    symbol: string,
    tpOrderId?: string,
    slOrderId?: string
  ): Promise<void> {
    if (!this.bybitClient) {
      return;
    }

    // On Bybit, we clear TP/SL by setting them to "0"
    // In hedge mode, clear both Long (1) and Short (2) sides
    for (const posIdx of [1, 2]) {
      try {
        await this.bybitClient.setTradingStop({
          symbol,
          positionIdx: posIdx,
          takeProfit: "0",
          stopLoss: "0",
        });
      } catch (error: any) {
        // Ignore errors for sides with no position
      }
    }
  }

  /**
   * Cancel order on Bybit
   */
  async cancelOrder(symbol: string, orderId: string): Promise<boolean> {
    if (!this.bybitClient) {
      return false;
    }

    try {
      await this.bybitClient.cancelOrder(symbol, orderId);
      return true;
    } catch (error: any) {
      console.error(`Error cancelling order ${orderId}:`, error);
      return false;
    }
  }
}
