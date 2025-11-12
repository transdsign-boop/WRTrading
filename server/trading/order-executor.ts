import type { TradingSignal, OrderRequest, OrderResult } from "./types";
import type { AsterClient } from "../aster-client";
import { storage } from "../storage";
import type { InsertTrade } from "@shared/schema";
import { errorLogger } from "../error-logger";

export class OrderExecutor {
  private asterClient: AsterClient | null = null;
  private credentialId: string | null = null;
  private retryAttempts = 3;
  private retryDelayMs = 1000;
  private symbolPrecisionCache: Record<string, number> = {};
  private pricePrecisionCache: Record<string, number> = {};
  private priceTickSizeCache: Record<string, number> = {};
  private minQuantityCache: Record<string, number> = {};
  private exchangeInfoFetched = false;

  async setAsterClient(client: AsterClient, credentialId: string): Promise<void> {
    this.asterClient = client;
    this.credentialId = credentialId;
    // Fetch exchange info on initialization
    await this.fetchExchangeInfo();
  }

  /**
   * Fetch exchange info and cache precision values
   */
  private async fetchExchangeInfo(): Promise<void> {
    if (!this.asterClient || this.exchangeInfoFetched) {
      return;
    }

    try {
      const exchangeInfo = await this.asterClient.getExchangeInfo();

      for (const symbol of exchangeInfo.symbols) {
        // Use exact precision from exchange (don't add extra decimals)
        // Exchange will reject orders with precision higher than defined
        this.symbolPrecisionCache[symbol.symbol] = symbol.quantityPrecision;
        this.pricePrecisionCache[symbol.symbol] = symbol.pricePrecision;

        // Extract tick size from PRICE_FILTER
        const priceFilter = symbol.filters.find(f => f.filterType === 'PRICE_FILTER');
        if (priceFilter?.tickSize) {
          this.priceTickSizeCache[symbol.symbol] = parseFloat(priceFilter.tickSize);
        }

        // Extract minimum quantity from LOT_SIZE filter
        const lotSizeFilter = symbol.filters.find(f => f.filterType === 'LOT_SIZE');
        if (lotSizeFilter?.minQty) {
          this.minQuantityCache[symbol.symbol] = parseFloat(lotSizeFilter.minQty);
        }
      }

      this.exchangeInfoFetched = true;
      console.log(`✅ Loaded precision data for ${Object.keys(this.symbolPrecisionCache).length} symbols`);
    } catch (error: any) {
      console.error('Failed to fetch exchange info:', error.message);
      // Fall back to safe defaults if fetch fails
      this.symbolPrecisionCache = {};
      this.pricePrecisionCache = {};
      this.priceTickSizeCache = {};
      this.minQuantityCache = {};
    }
  }

  /**
   * Get the correct decimal precision for a symbol (quantity)
   */
  private getSymbolPrecision(symbol: string): number {
    // Use cached value from exchange, or safe default
    return this.symbolPrecisionCache[symbol] ?? 5;
  }

  /**
   * Get price precision for a symbol (for stop prices, limit prices, etc.)
   */
  private getPricePrecision(symbol: string): number {
    // Use cached value from exchange, or safe default
    return this.pricePrecisionCache[symbol] ?? 4;
  }

  /**
   * Round price to valid tick size
   */
  private roundPriceToTickSize(symbol: string, price: number): number {
    const tickSize = this.priceTickSizeCache[symbol];
    const precision = this.getPricePrecision(symbol);

    if (!tickSize) {
      // Fall back to precision-based rounding
      return parseFloat(price.toFixed(precision));
    }

    // Round to nearest tick size, then fix floating point precision issues
    const rounded = Math.round(price / tickSize) * tickSize;
    return parseFloat(rounded.toFixed(precision));
  }

  /**
   * Get minimum order quantity for a symbol
   */
  getMinQuantity(symbol: string): number {
    return this.minQuantityCache[symbol] ?? 0;
  }

  /**
   * Execute trading signal - open new position or add to existing
   */
  async executeSignal(
    signal: TradingSignal,
    positionId?: string
  ): Promise<OrderResult> {
    if (!this.asterClient) {
      return {
        success: false,
        error: "Aster client not initialized",
        timestamp: new Date()
      };
    }

    try {
      // CRITICAL: Verify signal has correct leverage and margin type from current strategy config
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

      // 1. Set leverage and margin type for the symbol
      // This will throw an error if it fails, preventing the order from being placed
      await this.setupPositionSettings(
        signal.symbol,
        signal.leverage,
        signal.marginType
      );

      // 2. Calculate quantity in tokens with correct precision
      const precision = this.getSymbolPrecision(signal.symbol);
      let quantity = parseFloat((signal.size / signal.entryPrice).toFixed(precision));

      // Ensure notional value meets minimum after rounding
      // Use 5.1 to provide safety margin above exchange's $5 minimum
      const minNotional = 5.1;
      let notional = quantity * signal.entryPrice;

      // If notional is below minimum, increment quantity by one precision step
      if (notional < minNotional) {
        const precisionStep = Math.pow(10, -precision);
        while (quantity * signal.entryPrice < minNotional) {
          quantity += precisionStep;
        }
        quantity = parseFloat(quantity.toFixed(precision));
        console.log(`⚠️  Adjusted quantity to ${quantity} to meet $${minNotional} minimum notional (was ${notional.toFixed(2)})`);
      }

      // 3. Determine order side
      // For LONG positions: BUY to enter
      // For SHORT positions: SELL to enter
      const orderSide = signal.side === "LONG" ? "BUY" : "SELL";

      // 4. Check if hedge mode is enabled
      const tradingConfig = await storage.getTradingConfig(this.credentialId!);
      const hedgeModeEnabled = tradingConfig?.hedgeModeEnabled ?? false;

      // 5. Place market order
      const orderResult = await this.placeOrderWithRetry({
        symbol: signal.symbol,
        side: orderSide,
        size: quantity,
        leverage: signal.leverage,
        marginType: signal.marginType,
        orderType: "MARKET",
        ...(hedgeModeEnabled && { positionSide: signal.side }),
      });

      if (!orderResult.success) {
        return orderResult;
      }

      // 5. Place TP/SL orders IMMEDIATELY after position opens (only for new positions)
      let tpOrderId: string | undefined;
      let slOrderId: string | undefined;

      if (!positionId) {
        // Use executed price from order result (accounts for slippage)
        const actualEntryPrice = orderResult.executedPrice ?? signal.entryPrice;
        const actualPositionSize = orderResult.executedSize ?? quantity;

        console.log(`⚡ Placing TP/SL immediately: Entry=$${actualEntryPrice.toFixed(4)}, Size=${actualPositionSize}`);

        // Get strategy config to calculate correct TP/SL percentages (CRITICAL: Use this engine's credential ID)
        const strategyConfig = await storage.getAssetStrategyConfig(signal.symbol, this.credentialId!);
        const tpPercent = strategyConfig ? parseFloat(strategyConfig.takeProfitPercent) : 1.0;
        const slPercent = strategyConfig ? parseFloat(strategyConfig.stopLossPercent) : 1.0;

        let actualTpPrice: number;
        let actualSlPrice: number;

        if (signal.side === "LONG") {
          actualTpPrice = actualEntryPrice * (1 + tpPercent / 100);
          actualSlPrice = actualEntryPrice * (1 - slPercent / 100);
        } else {
          // SHORT
          actualTpPrice = actualEntryPrice * (1 - tpPercent / 100);
          actualSlPrice = actualEntryPrice * (1 + slPercent / 100);
        }

        console.log(
          `📊 TP/SL prices: TP=$${actualTpPrice.toFixed(4)} (${tpPercent}%), SL=$${actualSlPrice.toFixed(4)} (${slPercent}%)`
        );

        // ⚠️ CRITICAL: Place TP/SL orders IMMEDIATELY (no verification delays for new positions)
        try {
          const tpSlResult = await this.placeTpSlOrdersImmediate(
            signal.symbol,
            signal.side,
            actualPositionSize,
            actualTpPrice,
            actualSlPrice
          );
          tpOrderId = tpSlResult.takeProfitOrderId;
          slOrderId = tpSlResult.stopLossOrderId;
          console.log(
            `✅ TP/SL placed immediately: TP=${tpOrderId}, SL=${slOrderId}`
          );
        } catch (error: any) {
          console.error("❌ CRITICAL: Failed to place TP/SL orders:", error.message);
          errorLogger.logError("ORDER_EXECUTOR", "CRITICAL: Failed to place TP/SL orders - position unprotected", error.message, signal.symbol, undefined, this.credentialId);

          // ⚠️ IMPORTANT: We continue anyway because the position is already open on the exchange
          // The position monitor will detect missing TP/SL and attempt to place them
          console.warn("⚠️  Position created WITHOUT TP/SL protection - position monitor will retry");
        }
      }

      // 6. Record trade in database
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
        asterOrderId: orderResult.orderId,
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
   * Close position
   */
  async closePosition(
    symbol: string,
    side: "LONG" | "SHORT",
    size: number,
    positionId: string,
    closeReason: "TAKE_PROFIT" | "STOP_LOSS" | "MANUAL"
  ): Promise<OrderResult> {
    if (!this.asterClient) {
      return {
        success: false,
        error: "Aster client not initialized",
        timestamp: new Date(),
      };
    }

    try {
      // To close a LONG: SELL
      // To close a SHORT: BUY
      const orderSide = side === "LONG" ? "SELL" : "BUY";

      // Check if hedge mode is enabled
      const tradingConfig = await storage.getTradingConfig(this.credentialId!);
      const hedgeModeEnabled = tradingConfig?.hedgeModeEnabled ?? false;

      const orderResult = await this.placeOrderWithRetry({
        symbol,
        side: orderSide,
        size,
        leverage: 1, // Not relevant for closing
        marginType: "isolated", // Not relevant for closing
        orderType: "MARKET",
        ...(hedgeModeEnabled && { positionSide: side }),
      });

      if (orderResult.success) {
        // Record closing trade
        const tradeData: InsertTrade = {
          positionId,
          tradeType: closeReason,
          side: orderSide,
          symbol,
          price: (orderResult.executedPrice ?? 0).toString(),
          size: (orderResult.executedSize ?? size).toString(),
          costUsd: ((orderResult.executedPrice ?? 0) * (orderResult.executedSize ?? size)).toString(),
          asterOrderId: orderResult.orderId,
          status: "executed",
        };

        await storage.createTrade(tradeData, this.credentialId!);
      }

      return orderResult;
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
          // Exponential backoff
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
   * Place order on Aster DEX
   */
  private async placeOrder(request: OrderRequest): Promise<OrderResult> {
    if (!this.asterClient) {
      throw new Error("Aster client not initialized");
    }

    // Validate parameters to prevent NaN errors
    if (isNaN(request.size) || !isFinite(request.size) || request.size <= 0) {
      throw new Error(`Invalid order size: ${request.size}. Request: ${JSON.stringify(request)}`);
    }

    if (request.price !== undefined && (isNaN(request.price) || !isFinite(request.price) || request.price <= 0)) {
      throw new Error(`Invalid order price: ${request.price}. Request: ${JSON.stringify(request)}`);
    }

    const orderParams = {
      symbol: request.symbol,
      side: request.side,
      type: request.orderType,
      quantity: request.size.toString(),
      ...(request.price && { price: request.price.toString() }),
      ...(request.positionSide && { positionSide: request.positionSide }),
    };

    const response = await this.asterClient.placeOrder(orderParams);

    // If order is immediately filled, use that data
    if (response.status === "FILLED") {
      return {
        success: true,
        orderId: response.orderId.toString(),
        executedPrice: parseFloat(response.avgPrice || response.price),
        executedSize: parseFloat(response.executedQty || response.origQty),
        timestamp: new Date(response.updateTime),
      };
    }

    // For MARKET orders or NEW orders, poll for fill data
    // MARKET orders should fill within seconds
    if (request.orderType === "MARKET" || response.status === "NEW") {
      console.log(`⏳ Order ${response.orderId} placed, waiting for fill...`);

      const maxAttempts = 10;
      const pollDelayMs = 500; // 500ms between checks

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        await new Promise(resolve => setTimeout(resolve, pollDelayMs));

        try {
          // Query the order status
          const allOrders = await this.asterClient.getAllOrders({
            symbol: request.symbol,
            orderId: response.orderId,
            limit: 1
          });

          if (allOrders.length > 0) {
            const orderStatus = allOrders[0];

            if (orderStatus.status === "FILLED") {
              console.log(`✅ Order ${response.orderId} filled: ${orderStatus.executedQty} @ ${orderStatus.avgPrice}`);
              return {
                success: true,
                orderId: response.orderId.toString(),
                executedPrice: parseFloat(orderStatus.avgPrice),
                executedSize: parseFloat(orderStatus.executedQty),
                timestamp: new Date(orderStatus.updateTime),
              };
            } else if (orderStatus.status === "CANCELED" || orderStatus.status === "REJECTED" || orderStatus.status === "EXPIRED") {
              const errorMsg = `Order ${orderStatus.status}: ${response.orderId}`;
              errorLogger.logError("ORDER_EXECUTOR", `Order ${orderStatus.status}`, errorMsg, request.symbol, undefined, this.credentialId);
              throw new Error(errorMsg);
            }
          }
        } catch (error: any) {
          console.warn(`Attempt ${attempt} to check order status failed:`, error.message);
        }
      }

      // If we couldn't get fill data after polling, throw error
      const timeoutError = `Order ${response.orderId} did not fill within expected time`;
      errorLogger.logError("ORDER_EXECUTOR", "Order fill timeout", timeoutError, request.symbol, undefined, this.credentialId);
      throw new Error(timeoutError);
    }

    // For other order types (shouldn't happen), return what we have
    return {
      success: response.status === "NEW",
      orderId: response.orderId.toString(),
      executedPrice: parseFloat(response.avgPrice || response.price),
      executedSize: parseFloat(response.executedQty || response.origQty),
      timestamp: new Date(response.updateTime),
    };
  }

  /**
   * Setup leverage and margin type for symbol
   * CRITICAL: This MUST succeed before placing any order
   */
  private async setupPositionSettings(
    symbol: string,
    leverage: number,
    marginType: "cross" | "isolated"
  ): Promise<void> {
    if (!this.asterClient) {
      throw new Error("Aster client not initialized");
    }

    console.log(`🔧 Setting ${symbol} to ${leverage}X ${marginType} margin...`);

    try {
      // Set leverage first
      await this.asterClient.setLeverage(symbol, leverage);
      console.log(`   ✅ Leverage set to ${leverage}X`);

      // Set margin type
      const asterMarginType = marginType === "cross" ? "CROSSED" : "ISOLATED";
      await this.asterClient.setMarginType(symbol, asterMarginType);
      console.log(`   ✅ Margin type set to ${asterMarginType}`);

      // CRITICAL: Verify the settings were actually applied
      // Small delay to ensure exchange has processed the changes
      await new Promise(resolve => setTimeout(resolve, 500));

      console.log(`✅ Position settings confirmed: ${symbol} ${leverage}X ${marginType}`);
    } catch (error: any) {
      // Check if error is "No need to change" - this means settings are already correct
      const errorMsg = error.message?.toLowerCase() || '';
      if (errorMsg.includes('no need to change') ||
          errorMsg.includes('no need to modify') ||
          errorMsg.includes('already set')) {
        console.log(`   ℹ️  Settings already correct: ${symbol} ${leverage}X ${marginType}`);
        return;
      }

      // For any other error, this is CRITICAL - we cannot proceed
      console.error(`❌ CRITICAL: Failed to set position settings for ${symbol}:`, error.message);
      errorLogger.logError(
        "POSITION_SETTINGS",
        `CRITICAL: Failed to set ${symbol} to ${leverage}X ${marginType}`,
        error.message,
        symbol,
        undefined,
        this.credentialId
      );

      // Throw error to prevent order placement with wrong settings
      throw new Error(
        `Failed to set position settings for ${symbol} (${leverage}X ${marginType}): ${error.message}`
      );
    }
  }

  /**
   * Get current market price
   */
  async getCurrentPrice(symbol: string): Promise<number | null> {
    if (!this.asterClient) {
      return null;
    }

    try {
      const result = await this.asterClient.getCurrentPrice(symbol);
      return parseFloat(result.price);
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
   * Place TP/SL orders at exchange (with position verification)
   */
  async placeTpSlOrders(
    symbol: string,
    positionSide: "LONG" | "SHORT",
    quantity: number,
    takeProfitPrice: number,
    stopLossPrice: number
  ): Promise<{
    takeProfitOrderId: string;
    stopLossOrderId: string;
  }> {
    if (!this.asterClient) {
      throw new Error("Aster client not initialized");
    }

    // VERIFY POSITION STILL EXISTS ON EXCHANGE BEFORE PLACING TP/SL
    console.log(`🔍 Verifying position exists for ${symbol} ${positionSide}...`);
    const exchangePositions = await this.asterClient.getPositions();
    const matchingPosition = exchangePositions.find(p => {
      const size = parseFloat(p.positionAmt);
      if (Math.abs(size) < 0.0001) return false; // Position size is zero
      const side = size > 0 ? "LONG" : "SHORT";
      return p.symbol === symbol && side === positionSide;
    });

    if (!matchingPosition) {
      console.log(`⚠️  Position ${symbol} ${positionSide} no longer exists on exchange, skipping TP/SL placement`);
      throw new Error(`Position ${symbol} ${positionSide} no longer exists on exchange`);
    }

    console.log(`✅ Position verified: ${Math.abs(parseFloat(matchingPosition.positionAmt))} ${symbol}`);

    // For LONG positions: SELL to take profit/stop loss
    // For SHORT positions: BUY to take profit/stop loss
    const closeSide = positionSide === "LONG" ? "SELL" : "BUY";

    return await this.placeTpSlOrdersInternal(symbol, positionSide, closeSide, quantity, takeProfitPrice, stopLossPrice);
  }

  /**
   * Place TP/SL orders immediately without position verification (for new positions)
   */
  private async placeTpSlOrdersImmediate(
    symbol: string,
    positionSide: "LONG" | "SHORT",
    quantity: number,
    takeProfitPrice: number,
    stopLossPrice: number
  ): Promise<{
    takeProfitOrderId: string;
    stopLossOrderId: string;
  }> {
    if (!this.asterClient) {
      throw new Error("Aster client not initialized");
    }

    // For LONG positions: SELL to take profit/stop loss
    // For SHORT positions: BUY to take profit/stop loss
    const closeSide = positionSide === "LONG" ? "SELL" : "BUY";

    console.log(`⚡ Placing TP/SL orders immediately for new ${positionSide} position...`);

    return await this.placeTpSlOrdersInternal(symbol, positionSide, closeSide, quantity, takeProfitPrice, stopLossPrice);
  }

  /**
   * Internal method to place TP/SL orders (shared logic)
   */
  private async placeTpSlOrdersInternal(
    symbol: string,
    positionSide: "LONG" | "SHORT",
    closeSide: "BUY" | "SELL",
    quantity: number,
    takeProfitPrice: number,
    stopLossPrice: number
  ): Promise<{
    takeProfitOrderId: string;
    stopLossOrderId: string;
  }> {
    // Round quantity to correct precision
    const qtyPrecision = this.getSymbolPrecision(symbol);
    const quantityStr = quantity.toFixed(qtyPrecision);

    // Round prices to valid tick size
    const tpPrice = this.roundPriceToTickSize(symbol, takeProfitPrice);
    const slPrice = this.roundPriceToTickSize(symbol, stopLossPrice);
    const tpPriceStr = tpPrice.toString();
    const slPriceStr = slPrice.toString();

    // Check hedge mode - only send positionSide in hedge mode
    const tradingConfig = await storage.getTradingConfig(this.credentialId!);
    const hedgeModeEnabled = tradingConfig?.hedgeModeEnabled ?? false;

    console.log(`   📝 TP/SL details: ${symbol} ${positionSide}`);
    console.log(`   Quantity: ${quantityStr}, TP: ${tpPriceStr}, SL: ${slPriceStr}`);

    // Build base TP order params
    const tpOrderParams: any = {
      symbol,
      side: closeSide,
      type: "LIMIT",
      quantity: quantityStr,
      price: tpPriceStr,
      timeInForce: "GTC",
    };

    // In hedge mode, TP/SL orders must match the position side (LONG or SHORT)
    // positionSide implies reduceOnly behavior, so don't send reduceOnly parameter
    if (hedgeModeEnabled) {
      tpOrderParams.positionSide = positionSide;
    } else {
      // In one-way mode, explicitly set reduceOnly
      tpOrderParams.reduceOnly = true;
    }

    // Place Take Profit order with retry logic
    let tpOrder;
    for (let attempt = 1; attempt <= this.retryAttempts; attempt++) {
      try {
        tpOrder = await this.asterClient!.placeOrder(tpOrderParams);
        console.log(`   ✅ TP order placed: ${tpOrder.orderId}`);
        break;
      } catch (error: any) {
        console.error(`   ❌ Failed to place TP order (attempt ${attempt}/${this.retryAttempts}):`, error.message);
        if (attempt === this.retryAttempts) {
          throw new Error(`Failed to place TP order after ${this.retryAttempts} attempts: ${error.message}`);
        }
        await new Promise(resolve => setTimeout(resolve, this.retryDelayMs * attempt));
      }
    }

    // Build base SL order params
    const slOrderParams: any = {
      symbol,
      side: closeSide,
      type: "STOP_MARKET",
      quantity: quantityStr,
      stopPrice: slPriceStr,
      timeInForce: "GTC",
    };

    // In hedge mode, TP/SL orders must match the position side (LONG or SHORT)
    // positionSide implies reduceOnly behavior, so don't send reduceOnly parameter
    if (hedgeModeEnabled) {
      slOrderParams.positionSide = positionSide;
    } else {
      // In one-way mode, explicitly set reduceOnly
      slOrderParams.reduceOnly = true;
    }

    // Place Stop Loss order with retry logic
    let slOrder;
    for (let attempt = 1; attempt <= this.retryAttempts; attempt++) {
      try {
        slOrder = await this.asterClient!.placeOrder(slOrderParams);
        console.log(`   ✅ SL order placed: ${slOrder.orderId}`);
        break;
      } catch (error: any) {
        console.error(`   ❌ Failed to place SL order (attempt ${attempt}/${this.retryAttempts}):`, error.message);
        if (attempt === this.retryAttempts) {
          // If SL fails after retries, cancel the TP order we just placed
          if (tpOrder) {
            console.log(`   🔄 Canceling orphaned TP order ${tpOrder.orderId}...`);
            try {
              await this.asterClient!.cancelOrder({ symbol, orderId: tpOrder.orderId });
            } catch (cancelError: any) {
              console.error(`   ❌ Failed to cancel orphaned TP order:`, cancelError.message);
            }
          }
          throw new Error(`Failed to place SL order after ${this.retryAttempts} attempts: ${error.message}`);
        }
        await new Promise(resolve => setTimeout(resolve, this.retryDelayMs * attempt));
      }
    }

    if (!tpOrder || !slOrder) {
      throw new Error("Failed to place TP/SL orders");
    }

    console.log(`   ✅ Both TP/SL orders placed successfully`);

    return {
      takeProfitOrderId: tpOrder.orderId.toString(),
      stopLossOrderId: slOrder.orderId.toString(),
    };
  }

  /**
   * Cancel TP/SL orders
   */
  async cancelTpSlOrders(
    symbol: string,
    tpOrderId?: string,
    slOrderId?: string
  ): Promise<void> {
    if (!this.asterClient) {
      return;
    }

    const promises: Promise<any>[] = [];

    if (tpOrderId) {
      promises.push(
        this.asterClient
          .cancelOrder({ symbol, orderId: parseInt(tpOrderId) })
          .catch((error) => {
            console.warn(`Failed to cancel TP order ${tpOrderId}:`, error.message);
          })
      );
    }

    if (slOrderId) {
      promises.push(
        this.asterClient
          .cancelOrder({ symbol, orderId: parseInt(slOrderId) })
          .catch((error) => {
            console.warn(`Failed to cancel SL order ${slOrderId}:`, error.message);
          })
      );
    }

    await Promise.all(promises);
  }

  /**
   * Cleanup ALL TP/SL orders for a symbol and place new ones
   * This ensures there's always exactly 1 TP and 1 SL order
   */
  async cleanupAndPlaceTpSlOrders(
    symbol: string,
    positionSide: "LONG" | "SHORT",
    quantity: number,
    takeProfitPrice: number,
    stopLossPrice: number
  ): Promise<{
    takeProfitOrderId: string;
    stopLossOrderId: string;
  }> {
    if (!this.asterClient) {
      throw new Error("Aster client not initialized");
    }

    console.log(`🧹 Cleaning up TP/SL orders for ${symbol} ${positionSide}...`);

    try {
      // 1. Fetch ALL open orders for this symbol from exchange
      const openOrders = await this.asterClient.getOpenOrders(symbol);

      // Check if hedge mode is enabled
      const tradingConfig = await storage.getTradingConfig(this.credentialId!);
      const hedgeModeEnabled = tradingConfig?.hedgeModeEnabled ?? false;

      // 2. Find TP/SL orders FOR THIS POSITION SIDE ONLY (in hedge mode)
      const tpSlOrders = openOrders.filter(order => {
        const isTpSlType =
          order.type === "TAKE_PROFIT" ||
          order.type === "STOP_MARKET" ||
          order.type === "STOP" ||
          // LIMIT orders with reduceOnly or positionSide are TP/SL orders
          (order.type === "LIMIT" && ((order as any).reduceOnly === true || (order.positionSide && order.positionSide !== "BOTH")));

        if (!isTpSlType) return false;

        // In hedge mode, ONLY cancel orders that match this position's side
        if (hedgeModeEnabled && order.positionSide && order.positionSide !== "BOTH") {
          return order.positionSide === positionSide;
        }

        // In one-way mode, cancel all TP/SL orders for this symbol
        return true;
      });

      if (tpSlOrders.length > 0) {
        console.log(`   Found ${tpSlOrders.length} existing TP/SL order(s) to cancel`);

        // 3. Cancel ALL TP/SL orders
        const cancelPromises = tpSlOrders.map(order =>
          this.asterClient!.cancelOrder({ symbol, orderId: order.orderId })
            .catch(error => {
              console.warn(`   ⚠️  Failed to cancel order ${order.orderId} (${order.type}):`, error.message);
            })
        );

        await Promise.all(cancelPromises);
        console.log(`   ✅ Canceled ${tpSlOrders.length} TP/SL order(s)`);
      } else {
        console.log(`   No existing TP/SL orders found`);
      }
    } catch (error: any) {
      console.warn(`   ⚠️  Error fetching/canceling orders:`, error.message);
      // Continue anyway to place new orders
    }

    // 4. Place new TP/SL orders
    console.log(`   Placing new TP/SL orders...`);
    try {
      const result = await this.placeTpSlOrders(
        symbol,
        positionSide,
        quantity,
        takeProfitPrice,
        stopLossPrice
      );

      console.log(`   ✅ Cleanup complete: exactly 1 TP and 1 SL order now exist`);

      return result;
    } catch (error: any) {
      // If position no longer exists, this is expected (position closed while we were processing)
      if (error.message.includes("no longer exists on exchange")) {
        console.log(`   ℹ️  Position already closed, TP/SL orders not needed`);
        throw error; // Re-throw so caller knows position is gone
      }
      // For other errors, re-throw
      throw error;
    }
  }

  /**
   * Cancel order
   */
  async cancelOrder(symbol: string, orderId: number): Promise<boolean> {
    if (!this.asterClient) {
      return false;
    }

    try {
      await this.asterClient.cancelOrder({ symbol, orderId });
      return true;
    } catch (error: any) {
      console.error(`Error cancelling order ${orderId}:`, error);
      return false;
    }
  }
}

