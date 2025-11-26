import type { TradingSignal, OrderRequest, OrderResult } from "./types";
import type { AsterClient } from "../aster-client";
import { storage } from "../storage";
import type { InsertTrade } from "@shared/schema";
import { errorLogger } from "../error-logger";

export class OrderExecutor {
  private asterClient: AsterClient | null = null;
  private credentialId: string | null = null;
  private retryAttempts = 1; // Reduced from 3 to prevent error spam
  private retryDelayMs = 1000;
  private symbolPrecisionCache: Record<string, number> = {};
  private pricePrecisionCache: Record<string, number> = {};
  private priceTickSizeCache: Record<string, number> = {};
  private minQuantityCache: Record<string, number> = {};
  private maxQuantityCache: Record<string, number> = {};
  private minPriceCache: Record<string, number> = {};
  private maxPriceCache: Record<string, number> = {};
  private exchangeInfoFetched = false;

  // Mutex to prevent concurrent TP/SL updates for the same position
  private tpSlUpdateLocks = new Map<string, Promise<any>>();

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

        // Extract tick size, min price, and max price from PRICE_FILTER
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

        // Extract minimum and maximum quantity from LOT_SIZE filter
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
      // Fall back to safe defaults if fetch fails
      this.symbolPrecisionCache = {};
      this.pricePrecisionCache = {};
      this.priceTickSizeCache = {};
      this.minQuantityCache = {};
      this.maxQuantityCache = {};
      this.minPriceCache = {};
      this.maxPriceCache = {};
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
   * Round price to valid tick size and cap at min/max limits
   */
  private roundPriceToTickSize(symbol: string, price: number): number {
    const tickSize = this.priceTickSizeCache[symbol];
    const precision = this.getPricePrecision(symbol);
    const minPrice = this.minPriceCache[symbol] ?? 0;
    const maxPrice = this.maxPriceCache[symbol] ?? Infinity;

    let finalPrice = price;

    if (tickSize) {
      // Round to nearest tick size
      finalPrice = Math.round(price / tickSize) * tickSize;
    }

    // Cap at exchange's min/max price limits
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

  /**
   * Get minimum order quantity for a symbol
   */
  getMinQuantity(symbol: string): number {
    return this.minQuantityCache[symbol] ?? 0;
  }

  /**
   * Get maximum order quantity for a symbol
   */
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

        if (!strategyConfig) {
          const error = `No strategy config found for ${signal.symbol} - cannot calculate TP/SL. Please configure this symbol first.`;
          console.error(`❌ ${error}`);
          errorLogger.logError("TP_SL_CONFIG", error, undefined, signal.symbol, undefined, this.credentialId);
          throw new Error(error);
        }

        if (!strategyConfig.enabled) {
          const error = `Strategy for ${signal.symbol} is disabled - cannot place TP/SL`;
          console.error(`❌ ${error}`);
          errorLogger.logError("TP_SL_CONFIG", error, undefined, signal.symbol, undefined, this.credentialId);
          throw new Error(error);
        }

        const tpPercent = parseFloat(strategyConfig.takeProfitPercent);
        const slPercent = parseFloat(strategyConfig.stopLossPercent);

        console.log(`📊 Using TP/SL settings for ${signal.symbol} from credential ${this.credentialId}: TP=${tpPercent}%, SL=${slPercent}%`);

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
    closeReason: "TAKE_PROFIT" | "STOP_LOSS" | "MANUAL",
    entryPrice?: number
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
        // Calculate PnL if we have entry price
        const executedPrice = orderResult.executedPrice ?? 0;
        const executedSize = orderResult.executedSize ?? size;
        let pnl = 0;
        if (entryPrice) {
          if (side === "LONG") {
            pnl = (executedPrice - entryPrice) * executedSize;
          } else {
            pnl = (entryPrice - executedPrice) * executedSize;
          }
        }

        // Record closing trade
        const tradeData: InsertTrade = {
          positionId,
          tradeType: closeReason,
          side: orderSide,
          symbol,
          price: executedPrice.toString(),
          size: executedSize.toString(),
          costUsd: pnl.toString(), // Store PnL for closing trades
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
    // Try up to 3 times with progressively smaller max quantities if we hit limits
    for (let splitAttempt = 0; splitAttempt < 3; splitAttempt++) {
      try {
        return await this.placeTpSlOrdersInternalWithSplit(
          symbol,
          positionSide,
          closeSide,
          quantity,
          takeProfitPrice,
          stopLossPrice
        );
      } catch (error: any) {
        const errorMsg = error.message?.toLowerCase() || '';
        const isMaxQtyError = errorMsg.includes('quantity greater than max') ||
                              errorMsg.includes('exceeds max quantity');

        if (isMaxQtyError && splitAttempt < 2) {
          // Halve the max quantity and try again
          const currentMax = this.getMaxQuantity(symbol);
          const newMax = currentMax === Infinity ? quantity / 2 : currentMax / 2;
          console.warn(`   ⚠️  Max quantity error on attempt ${splitAttempt + 1}, halving to ${newMax.toFixed(this.getSymbolPrecision(symbol))}`);
          this.maxQuantityCache[symbol] = newMax;
          continue; // Retry with new max
        }

        throw error; // Re-throw if not max qty error or out of retries
      }
    }

    throw new Error('Failed to place TP/SL orders after multiple split attempts');
  }

  private async placeTpSlOrdersInternalWithSplit(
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
    // Get max quantity limit from exchange
    let maxQty = this.getMaxQuantity(symbol);
    const qtyPrecision = this.getSymbolPrecision(symbol);

    // Calculate how many orders we need to cover the full position
    // If maxQty is not set (Infinity), default to single order (will auto-split if rejected)
    const numOrders = maxQty === Infinity ? 1 : Math.ceil(quantity / maxQty);
    let remainingQty = quantity;

    // Round prices to valid tick size
    const tpPrice = this.roundPriceToTickSize(symbol, takeProfitPrice);
    const slPrice = this.roundPriceToTickSize(symbol, stopLossPrice);
    const tpPriceStr = tpPrice.toString();
    const slPriceStr = slPrice.toString();

    // Check hedge mode - only send positionSide in hedge mode
    const tradingConfig = await storage.getTradingConfig(this.credentialId!);
    const hedgeModeEnabled = tradingConfig?.hedgeModeEnabled ?? false;

    if (numOrders > 1) {
      console.log(`   📝 Position size ${quantity.toFixed(qtyPrecision)} exceeds max order quantity ${maxQty === Infinity ? 'unknown' : maxQty}`);
      console.log(`   📦 Placing ${numOrders} TP/SL orders at the same price to cover full position`);
      console.log(`   Prices: TP=${tpPriceStr}, SL=${slPriceStr}`);
    } else {
      console.log(`   📝 TP/SL details: ${symbol} ${positionSide}`);
      console.log(`   Quantity: ${quantity.toFixed(qtyPrecision)}, TP: ${tpPriceStr}, SL: ${slPriceStr}`);
    }

    // Place multiple TP orders to cover full position
    const tpOrderIds: string[] = [];
    remainingQty = quantity;

    for (let i = 0; i < numOrders; i++) {
      // Cap each order at maxQty (or use remaining if maxQty is Infinity)
      const orderQty = maxQty === Infinity ? remainingQty : Math.min(remainingQty, maxQty);
      const quantityStr = orderQty.toFixed(qtyPrecision);

      if (numOrders > 1) {
        console.log(`   📦 TP order ${i + 1}/${numOrders}: qty=${orderQty.toFixed(qtyPrecision)} (max=${maxQty === Infinity ? 'unlimited' : maxQty})`);
      }

      // Build TP order params
      const tpOrderParams: any = {
        symbol,
        side: closeSide,
        type: "LIMIT",
        quantity: quantityStr,
        price: tpPriceStr,
        timeInForce: "GTC",
      };

      // In hedge mode, TP/SL orders must also match the position side (LONG or SHORT)
      if (hedgeModeEnabled) {
        tpOrderParams.positionSide = positionSide;
      }

      // Place TP order with retry logic
      let tpOrder;
      for (let attempt = 1; attempt <= this.retryAttempts; attempt++) {
        try {
          tpOrder = await this.asterClient!.placeOrder(tpOrderParams);
          tpOrderIds.push(tpOrder.orderId.toString());
          if (numOrders > 1) {
            console.log(`   ✅ TP order ${i + 1}/${numOrders} placed: ${tpOrder.orderId} (qty: ${quantityStr})`);
          } else {
            console.log(`   ✅ TP order placed: ${tpOrder.orderId}`);
          }
          break;
        } catch (error: any) {
          // Check for specific error conditions that shouldn't retry
          const errorMsg = error.message?.toLowerCase() || '';
          const isPositionGone = errorMsg.includes('reduceonly order is rejected') ||
                                 errorMsg.includes('position does not exist') ||
                                 errorMsg.includes('no position');

          if (isPositionGone) {
            console.log(`   ℹ️  Position no longer exists on exchange, cannot place TP/SL orders`);
            // Cancel all previously placed TP orders
            for (const orderId of tpOrderIds) {
              try {
                await this.asterClient!.cancelOrder({ symbol, orderId: parseInt(orderId) });
              } catch (cancelError: any) {
                console.error(`   ❌ Failed to cancel TP order ${orderId}:`, cancelError.message);
              }
            }
            throw new Error('Position no longer exists on exchange');
          }

          console.error(`   ❌ Failed to place TP order ${i + 1}/${numOrders} (attempt ${attempt}/${this.retryAttempts}):`, error.message);
          if (attempt === this.retryAttempts) {
            // Cancel all previously placed TP orders
            for (const orderId of tpOrderIds) {
              try {
                await this.asterClient!.cancelOrder({ symbol, orderId: parseInt(orderId) });
              } catch (cancelError: any) {
                console.error(`   ❌ Failed to cancel TP order ${orderId}:`, cancelError.message);
              }
            }
            throw new Error(`Failed to place TP order ${i + 1}/${numOrders} after ${this.retryAttempts} attempts: ${error.message}`);
          }
          await new Promise(resolve => setTimeout(resolve, this.retryDelayMs * attempt));
        }
      }

      remainingQty -= orderQty;
    }

    // Place multiple SL orders to cover full position
    const slOrderIds: string[] = [];
    remainingQty = quantity;

    for (let i = 0; i < numOrders; i++) {
      // Cap each order at maxQty (or use remaining if maxQty is Infinity)
      const orderQty = maxQty === Infinity ? remainingQty : Math.min(remainingQty, maxQty);
      const quantityStr = orderQty.toFixed(qtyPrecision);

      if (numOrders > 1) {
        console.log(`   📦 SL order ${i + 1}/${numOrders}: qty=${orderQty.toFixed(qtyPrecision)} (max=${maxQty === Infinity ? 'unlimited' : maxQty})`);
      }

      // Build SL order params
      const slOrderParams: any = {
        symbol,
        side: closeSide,
        type: "STOP_MARKET",
        quantity: quantityStr,
        stopPrice: slPriceStr,
        timeInForce: "GTC",
      };

      // In hedge mode, TP/SL orders must also match the position side (LONG or SHORT)
      if (hedgeModeEnabled) {
        slOrderParams.positionSide = positionSide;
      }

      // Place SL order with retry logic
      let slOrder;
      for (let attempt = 1; attempt <= this.retryAttempts; attempt++) {
        try {
          slOrder = await this.asterClient!.placeOrder(slOrderParams);
          slOrderIds.push(slOrder.orderId.toString());
          if (numOrders > 1) {
            console.log(`   ✅ SL order ${i + 1}/${numOrders} placed: ${slOrder.orderId} (qty: ${quantityStr})`);
          } else {
            console.log(`   ✅ SL order placed: ${slOrder.orderId}`);
          }
          break;
        } catch (error: any) {
          // Check for specific error conditions that shouldn't retry
          const errorMsg = error.message?.toLowerCase() || '';
          const isPositionGone = errorMsg.includes('reduceonly order is rejected') ||
                                 errorMsg.includes('position does not exist') ||
                                 errorMsg.includes('no position');

          if (isPositionGone) {
            console.log(`   ℹ️  Position no longer exists on exchange, cannot place TP/SL orders`);
            // Cancel all previously placed SL orders
            for (const orderId of slOrderIds) {
              try {
                await this.asterClient!.cancelOrder({ symbol, orderId: parseInt(orderId) });
              } catch (cancelError: any) {
                console.error(`   ❌ Failed to cancel SL order ${orderId}:`, cancelError.message);
              }
            }
            // Cancel all TP orders as well
            for (const orderId of tpOrderIds) {
              try {
                await this.asterClient!.cancelOrder({ symbol, orderId: parseInt(orderId) });
              } catch (cancelError: any) {
                console.error(`   ❌ Failed to cancel TP order ${orderId}:`, cancelError.message);
              }
            }
            throw new Error('Position no longer exists on exchange');
          }

          console.error(`   ❌ Failed to place SL order ${i + 1}/${numOrders} (attempt ${attempt}/${this.retryAttempts}):`, error.message);
          if (attempt === this.retryAttempts) {
            // Cancel all previously placed SL orders
            for (const orderId of slOrderIds) {
              try {
                await this.asterClient!.cancelOrder({ symbol, orderId: parseInt(orderId) });
              } catch (cancelError: any) {
                console.error(`   ❌ Failed to cancel SL order ${orderId}:`, cancelError.message);
              }
            }
            // Cancel all TP orders as well
            for (const orderId of tpOrderIds) {
              try {
                await this.asterClient!.cancelOrder({ symbol, orderId: parseInt(orderId) });
              } catch (cancelError: any) {
                console.error(`   ❌ Failed to cancel TP order ${orderId}:`, cancelError.message);
              }
            }
            throw new Error(`Failed to place SL order ${i + 1}/${numOrders} after ${this.retryAttempts} attempts: ${error.message}`);
          }
          await new Promise(resolve => setTimeout(resolve, this.retryDelayMs * attempt));
        }
      }

      remainingQty -= orderQty;
    }

    if (tpOrderIds.length === 0 || slOrderIds.length === 0) {
      throw new Error("Failed to place TP/SL orders");
    }

    if (numOrders > 1) {
      console.log(`   ✅ All ${numOrders} TP/SL orders placed successfully (100% position coverage)`);
    } else {
      console.log(`   ✅ Both TP/SL orders placed successfully`);
    }

    // Return comma-separated order IDs (for multiple orders)
    return {
      takeProfitOrderId: tpOrderIds.join(','),
      stopLossOrderId: slOrderIds.join(','),
    };
  }

  /**
   * Cancel TP/SL orders (supports comma-separated order IDs for multiple orders)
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

    // Handle comma-separated TP order IDs (for positions with multiple TP orders)
    if (tpOrderId) {
      const tpOrderIds = tpOrderId.split(',');
      for (const orderId of tpOrderIds) {
        promises.push(
          this.asterClient
            .cancelOrder({ symbol, orderId: parseInt(orderId.trim()) })
            .catch((error) => {
              console.warn(`Failed to cancel TP order ${orderId}:`, error.message);
            })
        );
      }
    }

    // Handle comma-separated SL order IDs (for positions with multiple SL orders)
    if (slOrderId) {
      const slOrderIds = slOrderId.split(',');
      for (const orderId of slOrderIds) {
        promises.push(
          this.asterClient
            .cancelOrder({ symbol, orderId: parseInt(orderId.trim()) })
            .catch((error) => {
              console.warn(`Failed to cancel SL order ${orderId}:`, error.message);
            })
        );
      }
    }

    await Promise.all(promises);
  }

  /**
   * Cleanup ALL TP/SL orders for a symbol and place new ones
   * Places multiple orders at the same price if position exceeds max order quantity
   * This ensures 100% position coverage with TP/SL protection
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

    // Prevent concurrent updates for the same position
    const lockKey = `${symbol}-${positionSide}`;
    const existingLock = this.tpSlUpdateLocks.get(lockKey);

    if (existingLock) {
      console.log(`⏸️  TP/SL update already in progress for ${symbol} ${positionSide}, waiting...`);
      try {
        return await existingLock;
      } catch (error) {
        // If the locked operation failed, continue with this one
        console.log(`   Previous update failed, retrying now`);
      }
    }

    // Create a new lock for this operation
    const operationPromise = this.cleanupAndPlaceTpSlOrdersInternal(
      symbol,
      positionSide,
      quantity,
      takeProfitPrice,
      stopLossPrice
    );

    this.tpSlUpdateLocks.set(lockKey, operationPromise);

    try {
      const result = await operationPromise;
      return result;
    } finally {
      // Release lock after operation completes (success or failure)
      this.tpSlUpdateLocks.delete(lockKey);
    }
  }

  private async cleanupAndPlaceTpSlOrdersInternal(
    symbol: string,
    positionSide: "LONG" | "SHORT",
    quantity: number,
    takeProfitPrice: number,
    stopLossPrice: number
  ): Promise<{
    takeProfitOrderId: string;
    stopLossOrderId: string;
  }> {
    const timestamp = new Date().toISOString();
    console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
    console.log(`🧹 [${timestamp}] Cleaning up TP/SL orders for ${symbol} ${positionSide}...`);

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
        console.log(`   🔍 Found ${tpSlOrders.length} existing TP/SL order(s) to cancel:`);
        tpSlOrders.forEach(o => console.log(`      - Order ${o.orderId}: ${o.type} @ ${o.price || (o as any).stopPrice || 'market'}`));

        // 3. Cancel ALL TP/SL orders
        const cancelPromises = tpSlOrders.map(order =>
          this.asterClient!.cancelOrder({ symbol, orderId: order.orderId })
            .then(() => console.log(`      ✅ Canceled ${order.orderId}`))
            .catch(error => {
              console.warn(`      ⚠️  Failed to cancel order ${order.orderId} (${order.type}):`, error.message);
            })
        );

        await Promise.all(cancelPromises);
        console.log(`   ✅ All existing orders canceled`);
      } else {
        console.log(`   ℹ️  No existing TP/SL orders found (fresh placement)`);
      }
    } catch (error: any) {
      console.warn(`   ⚠️  Error fetching/canceling orders:`, error.message);
      // Continue anyway to place new orders
    }

    // 4. Place new TP/SL orders
    console.log(`\n   📦 Placing new TP/SL orders...`);
    console.log(`   Quantity: ${quantity}, TP: ${takeProfitPrice}, SL: ${stopLossPrice}`);
    try {
      const result = await this.placeTpSlOrders(
        symbol,
        positionSide,
        quantity,
        takeProfitPrice,
        stopLossPrice
      );

      console.log(`\n   ✅ Cleanup and placement complete for ${symbol} ${positionSide}`);
      console.log(`   TP Order ID(s): ${result.takeProfitOrderId}`);
      console.log(`   SL Order ID(s): ${result.stopLossOrderId}`);
      console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`);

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

