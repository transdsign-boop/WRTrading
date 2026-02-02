/**
 * TP/SL Manager - Bybit version using setTradingStop() API
 *
 * Key difference from Aster:
 * - Aster uses separate LIMIT/STOP_MARKET orders for TP/SL
 * - Bybit manages TP/SL at the POSITION level via setTradingStop()
 * - No separate order IDs to track - just check position.takeProfit/stopLoss fields
 * - Massively simpler: one API call instead of multiple order placements
 */

import { BybitClient } from '../bybit-client';
import { storage } from '../storage';

interface TpSlResult {
  takeProfitOrderId: string; // "active" sentinel - Bybit doesn't return order IDs for TP/SL
  stopLossOrderId: string;   // "active" sentinel
}

export class TpSlManager {
  private bybitClient: BybitClient;
  private credentialId: string;

  // Lock to prevent concurrent updates
  private updateLocks = new Map<string, Promise<TpSlResult>>();

  // Exchange limits cache for price rounding
  private tickSizeCache = new Map<string, number>();
  private pricePrecisionCache = new Map<string, number>();
  private minPriceCache = new Map<string, number>();
  private maxPriceCache = new Map<string, number>();

  constructor(bybitClient: BybitClient, credentialId: string) {
    this.bybitClient = bybitClient;
    this.credentialId = credentialId;
  }

  /**
   * Ensure position has TP/SL - main entry point
   * On Bybit, this is a single setTradingStop() call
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
    const updatePromise = this.updateTpSl(symbol, positionSide, quantity, entryPrice, tpPercent, slPercent);
    this.updateLocks.set(lockKey, updatePromise);

    try {
      const result = await updatePromise;
      return result;
    } finally {
      this.updateLocks.delete(lockKey);
    }
  }

  /**
   * Set TP/SL via Bybit's setTradingStop() API
   */
  private async updateTpSl(
    symbol: string,
    positionSide: 'LONG' | 'SHORT',
    quantity: number,
    entryPrice: number,
    tpPercent: number,
    slPercent: number
  ): Promise<TpSlResult> {
    console.log(`\n${'='.repeat(60)}`);
    console.log(`🔄 Setting TP/SL for ${symbol} ${positionSide}`);
    console.log(`   Entry: $${entryPrice}, Size: ${quantity}, TP: ${tpPercent}%, SL: ${slPercent}%`);

    // Calculate TP/SL prices
    let tpPrice: number;
    let slPrice: number;

    if (positionSide === 'LONG') {
      tpPrice = entryPrice * (1 + tpPercent / 100);
      slPrice = entryPrice * (1 - slPercent / 100);
    } else {
      tpPrice = entryPrice * (1 - tpPercent / 100);
      slPrice = entryPrice * (1 + slPercent / 100);
    }

    // Load exchange limits for price rounding if not cached
    if (!this.tickSizeCache.has(symbol)) {
      await this.loadExchangeLimits(symbol);
    }

    // Round to tick size and cap to min/max
    const finalTpPrice = this.roundAndCapPrice(symbol, tpPrice);
    const finalSlPrice = this.roundAndCapPrice(symbol, slPrice);

    // Determine positionIdx for Bybit (hedge mode: 1=Long, 2=Short)
    const hedgeModeEnabled = true; // Bybit demo uses hedge/both-sides mode

    let positionIdx = 0; // One-way mode default
    if (hedgeModeEnabled) {
      positionIdx = positionSide === 'LONG' ? 1 : 2;
    }

    // Validate TP/SL against current market price
    // Bybit requires: LONG SL < lastPrice < LONG TP; SHORT TP < lastPrice < SHORT SL
    let validTp = finalTpPrice;
    let validSl = finalSlPrice;
    try {
      const lastPrice = await this.bybitClient.getMarkPrice(symbol);
      if (lastPrice > 0) {
        if (positionSide === 'LONG') {
          if (finalSlPrice >= lastPrice) {
            console.log(`⚠️  SL $${finalSlPrice} >= lastPrice $${lastPrice} for LONG - position already past SL level`);
            validSl = 0; // Skip SL
          }
          if (finalTpPrice <= lastPrice) {
            console.log(`ℹ️  TP $${finalTpPrice} <= lastPrice $${lastPrice} for LONG - skipping TP`);
            validTp = 0; // Skip TP
          }
        } else {
          if (finalSlPrice <= lastPrice) {
            console.log(`⚠️  SL $${finalSlPrice} <= lastPrice $${lastPrice} for SHORT - position already past SL level`);
            validSl = 0; // Skip SL
          }
          if (finalTpPrice >= lastPrice) {
            console.log(`ℹ️  TP $${finalTpPrice} >= lastPrice $${lastPrice} for SHORT - skipping TP`);
            validTp = 0; // Skip TP
          }
        }
      }
    } catch (priceErr: any) {
      console.warn(`Failed to fetch current price for ${symbol}, proceeding with calculated TP/SL`);
    }

    if (validTp === 0 && validSl === 0) {
      console.log(`⏭️  Both TP and SL are invalid for ${symbol} ${positionSide} at current price - skipping`);
      return { takeProfitOrderId: 'skipped', stopLossOrderId: 'skipped' };
    }

    console.log(`   Target TP: ${validTp > 0 ? `$${validTp}` : 'skip'}, SL: ${validSl > 0 ? `$${validSl}` : 'skip'}`);

    // Build params - only include valid TP/SL
    const stopParams: any = {
      symbol,
      positionIdx,
    };
    if (validTp > 0) {
      stopParams.takeProfit = validTp.toString();
      stopParams.tpTriggerBy = "LastPrice";
    }
    if (validSl > 0) {
      stopParams.stopLoss = validSl.toString();
      stopParams.slTriggerBy = "LastPrice";
    }

    // Single API call to set TP/SL at position level
    await this.bybitClient.setTradingStop(stopParams);

    console.log(`✅ TP/SL set for ${symbol} ${positionSide}`);
    console.log(`   TP: $${finalTpPrice}, SL: $${finalSlPrice}`);
    console.log(`${'='.repeat(60)}\n`);

    // Bybit doesn't return separate order IDs for position-level TP/SL
    // Use sentinel values to indicate TP/SL is active
    return {
      takeProfitOrderId: 'active',
      stopLossOrderId: 'active',
    };
  }

  /**
   * Load exchange limits from API
   */
  private async loadExchangeLimits(symbol: string): Promise<void> {
    try {
      const info = await this.bybitClient.getInstrumentInfo(symbol);

      this.tickSizeCache.set(symbol, parseFloat(info.tickSize));
      this.minPriceCache.set(symbol, parseFloat(info.minPrice));
      this.maxPriceCache.set(symbol, parseFloat(info.maxPrice));

      // Calculate price precision from tick size
      const tickStr = info.tickSize;
      const decimalPart = tickStr.includes('.') ? tickStr.split('.')[1] : '';
      this.pricePrecisionCache.set(symbol, decimalPart.length);

      console.log(`   📋 Loaded limits for ${symbol}: tickSize=${info.tickSize}`);
    } catch (error: any) {
      console.warn(`   ⚠️  Failed to load exchange limits: ${error.message}`);
    }
  }

  /**
   * Round price to tick size and cap to min/max
   */
  private roundAndCapPrice(symbol: string, price: number): number {
    const tickSize = this.tickSizeCache.get(symbol);
    const precision = this.pricePrecisionCache.get(symbol) || 8;
    const minPrice = this.minPriceCache.get(symbol) || 0;
    const maxPrice = this.maxPriceCache.get(symbol) || Infinity;

    let finalPrice = price;

    if (tickSize) {
      finalPrice = Math.round(price / tickSize) * tickSize;
    }

    if (finalPrice < minPrice) {
      console.warn(`   ⚠️  Price ${finalPrice} below min ${minPrice}, using min`);
      finalPrice = minPrice;
    }
    if (finalPrice > maxPrice) {
      console.warn(`   ⚠️  Price ${finalPrice} above max ${maxPrice}, using max`);
      finalPrice = maxPrice;
    }

    return parseFloat(finalPrice.toFixed(precision));
  }
}
