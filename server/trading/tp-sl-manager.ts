/**
 * TP/SL Manager - Clean, simple, reliable TP/SL order management
 *
 * Rules:
 * 1. Every open position MUST have TP and SL orders
 * 2. TP = LIMIT orders (reduce-only)
 * 3. SL = STOP_MARKET orders (reduce-only)
 * 4. Multiple orders at same price if position exceeds max quantity
 * 5. No race conditions - one update at a time per position
 */

import { AsterClient } from '../aster-client';
import { storage } from '../storage';

interface TpSlResult {
  takeProfitOrderIds: string[];
  stopLossOrderIds: string[];
}

export class TpSlManager {
  private asterClient: AsterClient;
  private credentialId: string;

  // Lock to prevent concurrent updates
  private updateLocks = new Map<string, Promise<TpSlResult>>();

  // Exchange limits cache
  private maxQuantityCache = new Map<string, number>(); // For LIMIT orders
  private maxMarketQuantityCache = new Map<string, number>(); // For STOP_MARKET orders
  private maxPriceCache = new Map<string, number>();
  private minPriceCache = new Map<string, number>();
  private tickSizeCache = new Map<string, number>();
  private symbolPrecisionCache = new Map<string, number>();
  private pricePrecisionCache = new Map<string, number>();

  constructor(asterClient: AsterClient, credentialId: string) {
    this.asterClient = asterClient;
    this.credentialId = credentialId;
  }

  /**
   * Ensure position has TP/SL orders - main entry point
   */
  async ensurePositionHasTpSl(
    symbol: string,
    positionSide: 'LONG' | 'SHORT',
    quantity: number,
    entryPrice: number,
    tpPercent: number,
    slPercent: number
  ): Promise<TpSlResult> {
    const lockKey = `${symbol}-${positionSide}`;

    // Check if update already in progress
    const existingLock = this.updateLocks.get(lockKey);
    if (existingLock) {
      console.log(`⏳ TP/SL update already in progress for ${symbol} ${positionSide}, waiting...`);
      return await existingLock;
    }

    // Create new lock
    const updatePromise = this.updateTpSlOrders(symbol, positionSide, quantity, entryPrice, tpPercent, slPercent);
    this.updateLocks.set(lockKey, updatePromise);

    try {
      const result = await updatePromise;
      return result;
    } finally {
      this.updateLocks.delete(lockKey);
    }
  }

  /**
   * Main update logic - cancel old orders and place new ones
   */
  private async updateTpSlOrders(
    symbol: string,
    positionSide: 'LONG' | 'SHORT',
    quantity: number,
    entryPrice: number,
    tpPercent: number,
    slPercent: number
  ): Promise<TpSlResult> {
    console.log(`\n${'='.repeat(60)}`);
    console.log(`🔄 Updating TP/SL for ${symbol} ${positionSide}`);
    console.log(`   Entry: $${entryPrice}, Size: ${quantity}, TP: ${tpPercent}%, SL: ${slPercent}%`);

    // Calculate TP/SL prices
    const tpPrice = positionSide === 'LONG'
      ? entryPrice * (1 + tpPercent / 100)
      : entryPrice * (1 - tpPercent / 100);

    const slPrice = positionSide === 'LONG'
      ? entryPrice * (1 - slPercent / 100)
      : entryPrice * (1 + slPercent / 100);

    console.log(`   Target TP: $${tpPrice.toFixed(6)}, SL: $${slPrice.toFixed(6)}`);

    // Step 1: Cancel ALL existing TP/SL orders for this position
    await this.cancelAllTpSlOrders(symbol, positionSide);

    // Step 2: Place new TP/SL orders
    const result = await this.placeNewTpSlOrders(symbol, positionSide, quantity, tpPrice, slPrice);

    console.log(`✅ TP/SL update complete for ${symbol} ${positionSide}`);
    console.log(`   TP Orders: ${result.takeProfitOrderIds.join(', ')}`);
    console.log(`   SL Orders: ${result.stopLossOrderIds.join(', ')}`);
    console.log(`${'='.repeat(60)}\n`);

    return result;
  }

  /**
   * Cancel all TP/SL orders for a position
   */
  private async cancelAllTpSlOrders(symbol: string, positionSide: 'LONG' | 'SHORT'): Promise<void> {
    try {
      const openOrders = await this.asterClient.getOpenOrders(symbol);
      const tradingConfig = await storage.getTradingConfig(this.credentialId);
      const hedgeModeEnabled = tradingConfig?.hedgeModeEnabled ?? false;

      // Find all TP/SL orders
      const closeSide = positionSide === 'LONG' ? 'SELL' : 'BUY';
      const tpSlOrders = openOrders.filter(order => {
        // Must be the right side to close the position
        if (order.side !== closeSide) return false;

        // TP/SL order types
        const isTpSlType =
          order.type === 'LIMIT' ||
          order.type === 'TAKE_PROFIT' ||
          order.type === 'TAKE_PROFIT_MARKET' ||
          order.type === 'STOP_MARKET' ||
          order.type === 'STOP';

        if (!isTpSlType) return false;

        // In hedge mode, match position side
        if (hedgeModeEnabled && order.positionSide && order.positionSide !== 'BOTH') {
          return order.positionSide === positionSide;
        }

        return true;
      });

      if (tpSlOrders.length > 0) {
        console.log(`   🗑️  Canceling ${tpSlOrders.length} existing order(s)...`);
        await Promise.all(
          tpSlOrders.map(order =>
            this.asterClient.cancelOrder({ symbol, orderId: order.orderId })
              .catch(err => console.warn(`      Failed to cancel ${order.orderId}: ${err.message}`))
          )
        );
        console.log(`   ✅ Canceled ${tpSlOrders.length} order(s)`);
      } else {
        console.log(`   ℹ️  No existing orders to cancel`);
      }
    } catch (error: any) {
      console.warn(`   ⚠️  Error canceling orders: ${error.message}`);
      // Continue anyway - we'll place new orders
    }
  }

  /**
   * Place new TP/SL orders (multiple if needed for large positions)
   */
  private async placeNewTpSlOrders(
    symbol: string,
    positionSide: 'LONG' | 'SHORT',
    totalQuantity: number,
    tpPrice: number,
    slPrice: number
  ): Promise<TpSlResult> {
    // Load exchange limits if not cached
    if (!this.maxQuantityCache.has(symbol)) {
      await this.loadExchangeLimits(symbol);
    }

    const maxQty = this.maxQuantityCache.get(symbol) || Infinity; // For LIMIT (TP) orders
    const maxMarketQty = this.maxMarketQuantityCache.get(symbol) || Infinity; // For STOP_MARKET (SL) orders
    const qtyPrecision = this.symbolPrecisionCache.get(symbol) || 4;
    const pricePrecision = this.pricePrecisionCache.get(symbol) || 6;

    // Round to tick size FIRST, then cap to min/max limits
    const tpRounded = this.roundToTickSize(symbol, tpPrice);
    const slRounded = this.roundToTickSize(symbol, slPrice);
    const finalTpPrice = this.capPrice(symbol, tpRounded);
    const finalSlPrice = this.capPrice(symbol, slRounded);

    // Calculate how many orders needed (TP and SL may need different amounts)
    const numTpOrders = maxQty === Infinity ? 1 : Math.ceil(totalQuantity / maxQty);
    const numSlOrders = maxMarketQty === Infinity ? 1 : Math.ceil(totalQuantity / maxMarketQty);

    console.log(`   📦 Placing ${numTpOrders} TP and ${numSlOrders} SL order(s)...`);

    const closeSide = positionSide === 'LONG' ? 'SELL' : 'BUY';
    const tradingConfig = await storage.getTradingConfig(this.credentialId);
    const hedgeModeEnabled = tradingConfig?.hedgeModeEnabled ?? false;

    // Place TP orders
    const tpOrderIds: string[] = [];
    let remainingQty = totalQuantity;

    for (let i = 0; i < numTpOrders; i++) {
      const orderQty = Math.min(remainingQty, maxQty === Infinity ? remainingQty : maxQty);
      const qtyStr = orderQty.toFixed(qtyPrecision);
      const priceStr = finalTpPrice.toFixed(pricePrecision);

      const orderParams: any = {
        symbol,
        side: closeSide,
        type: 'LIMIT',
        quantity: qtyStr,
        price: priceStr,
        timeInForce: 'GTC',
        reduceOnly: true, // CRITICAL: Prevents margin lock-up
      };

      if (hedgeModeEnabled) {
        orderParams.positionSide = positionSide;
      }

      try {
        const order = await this.asterClient.placeOrder(orderParams);
        tpOrderIds.push(order.orderId.toString());
        console.log(`      ✅ TP ${i + 1}/${numTpOrders}: ${order.orderId} (${qtyStr} @ $${priceStr})`);
      } catch (error: any) {
        console.error(`      ❌ Failed to place TP order ${i + 1}: ${error.message}`);

        // If position gone, stop trying
        if (error.message.toLowerCase().includes('position') &&
            error.message.toLowerCase().includes('not') ||
            error.message.toLowerCase().includes('reject')) {
          console.log(`      ℹ️  Position may be closed, stopping TP placement`);
          break;
        }

        throw error;
      }

      remainingQty -= orderQty;
    }

    // Place SL orders
    const slOrderIds: string[] = [];
    remainingQty = totalQuantity;

    for (let i = 0; i < numSlOrders; i++) {
      const orderQty = Math.min(remainingQty, maxMarketQty === Infinity ? remainingQty : maxMarketQty);
      const qtyStr = orderQty.toFixed(qtyPrecision);
      const stopPriceStr = finalSlPrice.toFixed(pricePrecision);

      const orderParams: any = {
        symbol,
        side: closeSide,
        type: 'STOP_MARKET',
        quantity: qtyStr,
        stopPrice: stopPriceStr,
        timeInForce: 'GTC',
        reduceOnly: true, // CRITICAL: Prevents margin lock-up
      };

      if (hedgeModeEnabled) {
        orderParams.positionSide = positionSide;
      }

      try {
        const order = await this.asterClient.placeOrder(orderParams);
        slOrderIds.push(order.orderId.toString());
        console.log(`      ✅ SL ${i + 1}/${numSlOrders}: ${order.orderId} (${qtyStr} @ $${stopPriceStr})`);
      } catch (error: any) {
        console.error(`      ❌ Failed to place SL order ${i + 1}: ${error.message}`);

        // If position gone, stop trying
        if (error.message.toLowerCase().includes('position') &&
            error.message.toLowerCase().includes('not') ||
            error.message.toLowerCase().includes('reject')) {
          console.log(`      ℹ️  Position may be closed, stopping SL placement`);

          // Cancel already-placed TP orders since we can't place SL
          console.log(`      🗑️  Canceling ${tpOrderIds.length} orphaned TP orders...`);
          await Promise.all(
            tpOrderIds.map(orderId =>
              this.asterClient.cancelOrder({ symbol, orderId: parseInt(orderId) })
                .catch(err => console.warn(`      Failed to cancel ${orderId}: ${err.message}`))
            )
          );
          break;
        }

        // Cancel already-placed orders on failure
        console.log(`      🗑️  Canceling ${tpOrderIds.length} TP orders due to SL failure...`);
        await Promise.all(
          tpOrderIds.map(orderId =>
            this.asterClient.cancelOrder({ symbol, orderId: parseInt(orderId) })
              .catch(err => console.warn(`      Failed to cancel ${orderId}: ${err.message}`))
          )
        );

        throw error;
      }

      remainingQty -= orderQty;
    }

    if (tpOrderIds.length === 0 || slOrderIds.length === 0) {
      throw new Error('Failed to place TP/SL orders');
    }

    return {
      takeProfitOrderIds: tpOrderIds,
      stopLossOrderIds: slOrderIds,
    };
  }

  /**
   * Load exchange limits from API
   */
  private async loadExchangeLimits(symbol: string): Promise<void> {
    try {
      const exchangeInfo = await this.asterClient.getExchangeInfo();
      const symbolInfo = exchangeInfo.symbols.find(s => s.symbol === symbol);

      if (!symbolInfo) {
        console.warn(`⚠️  Symbol ${symbol} not found in exchange info`);
        return;
      }

      // Precision
      this.symbolPrecisionCache.set(symbol, symbolInfo.quantityPrecision);
      this.pricePrecisionCache.set(symbol, symbolInfo.pricePrecision);

      // Lot size limits
      const lotSizeFilter = symbolInfo.filters.find(f => f.filterType === 'LOT_SIZE');
      if (lotSizeFilter?.maxQty) {
        this.maxQuantityCache.set(symbol, parseFloat(lotSizeFilter.maxQty));
      }

      // Market lot size limits (for STOP_MARKET orders)
      const marketLotSizeFilter = symbolInfo.filters.find(f => f.filterType === 'MARKET_LOT_SIZE');
      if (marketLotSizeFilter?.maxQty) {
        this.maxMarketQuantityCache.set(symbol, parseFloat(marketLotSizeFilter.maxQty));
      }

      // Price limits
      const priceFilter = symbolInfo.filters.find(f => f.filterType === 'PRICE_FILTER');
      if (priceFilter?.minPrice) {
        this.minPriceCache.set(symbol, parseFloat(priceFilter.minPrice));
      }
      if (priceFilter?.maxPrice) {
        this.maxPriceCache.set(symbol, parseFloat(priceFilter.maxPrice));
      }
      if (priceFilter?.tickSize) {
        this.tickSizeCache.set(symbol, parseFloat(priceFilter.tickSize));
      }

      console.log(`   📋 Loaded limits for ${symbol}: maxQty=${this.maxQuantityCache.get(symbol)}, tickSize=${this.tickSizeCache.get(symbol)}`);
    } catch (error: any) {
      console.warn(`   ⚠️  Failed to load exchange limits: ${error.message}`);
    }
  }

  /**
   * Round price to exchange tick size
   */
  private roundToTickSize(symbol: string, price: number): number {
    const tickSize = this.tickSizeCache.get(symbol);
    if (!tickSize) {
      return price; // No tick size info, return as-is
    }

    // Round to nearest tick
    const rounded = Math.round(price / tickSize) * tickSize;

    // Ensure we don't lose precision
    const precision = this.pricePrecisionCache.get(symbol) || 8;
    return parseFloat(rounded.toFixed(precision));
  }

  /**
   * Cap price to exchange min/max limits
   */
  private capPrice(symbol: string, price: number): number {
    const minPrice = this.minPriceCache.get(symbol) || 0;
    const maxPrice = this.maxPriceCache.get(symbol) || Infinity;

    if (price < minPrice) {
      console.warn(`   ⚠️  Price ${price} below min ${minPrice}, using min`);
      return minPrice;
    }
    if (price > maxPrice) {
      console.warn(`   ⚠️  Price ${price} above max ${maxPrice}, using max`);
      return maxPrice;
    }
    return price;
  }
}
