import { db } from "./db";
import { positions, apiCredentials, assetStrategyConfig } from "@shared/schema";
import { eq, and } from "drizzle-orm";
import { AsterClient } from "./aster-client";

// Cache for precision data
const symbolPrecisionCache: Record<string, number> = {};
const pricePrecisionCache: Record<string, number> = {};
const priceTickSizeCache: Record<string, number> = {};

async function fetchExchangeInfo(client: AsterClient): Promise<void> {
  const exchangeInfo = await client.getExchangeInfo();
  for (const symbol of exchangeInfo.symbols) {
    symbolPrecisionCache[symbol.symbol] = symbol.quantityPrecision;
    pricePrecisionCache[symbol.symbol] = symbol.pricePrecision;
    const priceFilter = symbol.filters.find((f: any) => f.filterType === 'PRICE_FILTER');
    if (priceFilter?.tickSize) {
      priceTickSizeCache[symbol.symbol] = parseFloat(priceFilter.tickSize);
    }
  }
  console.log(`✅ Loaded precision data\n`);
}

function getSymbolPrecision(symbol: string): number {
  return symbolPrecisionCache[symbol] ?? 5;
}

function getPricePrecision(symbol: string): number {
  return pricePrecisionCache[symbol] ?? 4;
}

function roundPriceToTickSize(symbol: string, price: number): number {
  const tickSize = priceTickSizeCache[symbol];
  const precision = getPricePrecision(symbol);
  if (!tickSize) {
    return parseFloat(price.toFixed(precision));
  }
  const rounded = Math.round(price / tickSize) * tickSize;
  return parseFloat(rounded.toFixed(precision));
}

async function syncAsterPositions() {
  console.log("=== SYNCING ASTER POSITIONS WITH EXCHANGE ===\n");

  const credsList = await db.select().from(apiCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);
  await fetchExchangeInfo(client);

  // Get trading config
  const tradingConfig = await db.query.tradingConfig.findFirst();
  const hedgeModeEnabled = tradingConfig?.hedgeModeEnabled ?? false;
  console.log(`Hedge mode: ${hedgeModeEnabled ? "ENABLED" : "DISABLED"}\n`);

  // Get LIVE exchange positions
  const exchangePositions = await client.getPositions();
  const asterExchangePositions = exchangePositions.filter(pos =>
    pos.symbol === "ASTERUSDT" && parseFloat(pos.positionAmt) !== 0
  );

  console.log(`Found ${asterExchangePositions.length} ASTER positions on exchange\n`);

  // Get DB positions
  const dbPositions = await db
    .select()
    .from(positions)
    .where(and(
      eq(positions.symbol, "ASTERUSDT"),
      eq(positions.status, "OPEN")
    ));

  console.log(`Found ${dbPositions.length} ASTER positions in database\n`);

  // Get strategy config
  const strategyConfigResults = await db
    .select()
    .from(assetStrategyConfig)
    .where(eq(assetStrategyConfig.symbol, "ASTERUSDT"))
    .limit(1);

  if (strategyConfigResults.length === 0) {
    console.error("❌ No strategy config found for ASTERUSDT");
    process.exit(1);
  }

  const strategyConfig = strategyConfigResults[0];
  const tpPercent = parseFloat(strategyConfig.takeProfitPercent);
  const slPercent = parseFloat(strategyConfig.stopLossPercent);

  console.log(`Strategy: TP=${tpPercent}%, SL=${slPercent}%\n`);

  // Cancel ALL existing ASTER orders first
  console.log("🗑️  Cancelling ALL existing ASTERUSDT orders...");
  const existingOrders = await client.getOpenOrders("ASTERUSDT");
  for (const order of existingOrders) {
    try {
      await client.cancelOrder({ symbol: "ASTERUSDT", orderId: order.orderId });
      console.log(`   ✅ Cancelled ${order.type} order ${order.orderId}`);
    } catch (error: any) {
      console.warn(`   ⚠️  Failed to cancel order ${order.orderId}: ${error.message}`);
    }
  }
  console.log();

  // Process each exchange position
  for (const exchangePos of asterExchangePositions) {
    const amt = parseFloat(exchangePos.positionAmt);
    const side = amt > 0 ? "LONG" : "SHORT";
    const positionSide = exchangePos.positionSide || (amt > 0 ? "LONG" : "SHORT");

    console.log(`${"=".repeat(60)}`);
    console.log(`📍 ASTERUSDT ${side}\n`);

    const liveEntryPrice = parseFloat(exchangePos.entryPrice);
    const livePositionSize = Math.abs(amt);
    const liveMarkPrice = parseFloat(exchangePos.markPrice);

    console.log(`LIVE Exchange Data:`);
    console.log(`   Entry Price: $${liveEntryPrice.toFixed(4)}`);
    console.log(`   Position Size: ${livePositionSize}`);
    console.log(`   Mark Price: $${liveMarkPrice.toFixed(4)}`);
    console.log(`   Unrealized PnL: $${exchangePos.unRealizedProfit}\n`);

    // Find matching DB position
    const dbPos = dbPositions.find(pos =>
      pos.side === side
    );

    if (!dbPos) {
      console.error(`❌ No matching DB position found for ${side}, skipping\n`);
      continue;
    }

    console.log(`DB Position Data:`);
    console.log(`   Entry Price: $${dbPos.entryPrice}`);
    console.log(`   Position Size: ${dbPos.currentSize}`);
    console.log(`   Old TP Order: ${dbPos.takeProfitOrderId || "NONE"}`);
    console.log(`   Old SL Order: ${dbPos.stopLossOrderId || "NONE"}\n`);

    // Calculate TP/SL from LIVE entry price
    let takeProfitPrice: number;
    let stopLossPrice: number;

    if (side === "LONG") {
      takeProfitPrice = liveEntryPrice * (1 + tpPercent / 100);
      stopLossPrice = liveEntryPrice * (1 - slPercent / 100);
    } else {
      takeProfitPrice = liveEntryPrice * (1 - tpPercent / 100);
      stopLossPrice = liveEntryPrice * (1 + slPercent / 100);
    }

    takeProfitPrice = roundPriceToTickSize("ASTERUSDT", takeProfitPrice);
    stopLossPrice = roundPriceToTickSize("ASTERUSDT", stopLossPrice);

    console.log(`📊 NEW TP/SL from LIVE entry:`);
    console.log(`   TP: $${takeProfitPrice.toFixed(4)}`);
    console.log(`   SL: $${stopLossPrice.toFixed(4)}\n`);

    // Check if TP would trigger immediately
    const wouldTriggerImmediate = side === "SHORT"
      ? takeProfitPrice >= liveMarkPrice
      : takeProfitPrice <= liveMarkPrice;

    if (wouldTriggerImmediate) {
      console.log(`⚠️  TP price would trigger immediately (position already at/past target)`);
      console.log(`   Current mark: $${liveMarkPrice.toFixed(4)}`);
      console.log(`   Target TP: $${takeProfitPrice.toFixed(4)}`);
      console.log(`   This position should likely be closed manually\n`);

      // Update DB but don't place orders
      await db
        .update(positions)
        .set({
          entryPrice: liveEntryPrice.toString(),
          currentSize: livePositionSize.toString(),
          takeProfitPrice: takeProfitPrice.toString(),
          stopLossPrice: stopLossPrice.toString(),
          takeProfitOrderId: null,
          stopLossOrderId: null,
        })
        .where(eq(positions.id, dbPos.id));

      console.log(`💾 Database updated (no orders placed)\n`);
      continue;
    }

    // Place new TP/SL orders
    console.log(`📝 Placing NEW TP/SL orders...`);

    const closeSide = side === "LONG" ? "SELL" : "BUY";
    const qtyPrecision = getSymbolPrecision("ASTERUSDT");
    const quantity = livePositionSize.toFixed(qtyPrecision);

    try {
      // Place Take Profit
      const tpOrderParams: any = {
        symbol: "ASTERUSDT",
        side: closeSide,
        type: "TAKE_PROFIT",
        quantity,
        price: takeProfitPrice.toString(),
        stopPrice: takeProfitPrice.toString(),
        timeInForce: "GTC",
      };

      if (hedgeModeEnabled) {
        tpOrderParams.positionSide = positionSide;
      } else {
        tpOrderParams.reduceOnly = true;
      }

      const tpOrder = await client.placeOrder(tpOrderParams);
      console.log(`   ✅ TP order placed: ${tpOrder.orderId}`);

      // Place Stop Loss
      const slOrderParams: any = {
        symbol: "ASTERUSDT",
        side: closeSide,
        type: "STOP_MARKET",
        quantity,
        stopPrice: stopLossPrice.toString(),
        timeInForce: "GTC",
      };

      if (hedgeModeEnabled) {
        slOrderParams.positionSide = positionSide;
      } else {
        slOrderParams.reduceOnly = true;
      }

      const slOrder = await client.placeOrder(slOrderParams);
      console.log(`   ✅ SL order placed: ${slOrder.orderId}\n`);

      // Update database with LIVE data and new order IDs
      console.log(`💾 Updating database with synced data...`);
      await db
        .update(positions)
        .set({
          entryPrice: liveEntryPrice.toString(),
          currentSize: livePositionSize.toString(),
          takeProfitPrice: takeProfitPrice.toString(),
          stopLossPrice: stopLossPrice.toString(),
          takeProfitOrderId: tpOrder.orderId.toString(),
          stopLossOrderId: slOrder.orderId.toString(),
        })
        .where(eq(positions.id, dbPos.id));

      console.log(`✅ Position synced successfully!\n`);
    } catch (error: any) {
      console.error(`❌ Failed to place orders: ${error.message}\n`);
    }
  }

  console.log("=".repeat(60));
  console.log("✅ SYNC COMPLETE\n");

  process.exit(0);
}

syncAsterPositions().catch((error) => {
  console.error("❌ Fatal error:", error);
  process.exit(1);
});
