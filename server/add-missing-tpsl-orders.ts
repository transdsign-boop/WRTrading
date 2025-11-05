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

async function addMissingOrders() {
  console.log("=== ADDING MISSING TP/SL ORDERS ===\n");

  const credsList = await db.select().from(apiCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);
  await fetchExchangeInfo(client);

  // Get positions missing orders: BTCUSDT SHORT and ASTERUSDT SHORT
  const positionsToFix = [
    { symbol: "BTCUSDT", side: "SHORT" },
    { symbol: "ASTERUSDT", side: "SHORT" }
  ];

  // Get trading config for hedge mode
  const tradingConfig = await db.query.tradingConfig.findFirst();
  const hedgeModeEnabled = tradingConfig?.hedgeModeEnabled ?? false;
  console.log(`Hedge mode: ${hedgeModeEnabled ? "ENABLED" : "DISABLED"}\n`);

  // Fetch all exchange positions once
  const exchangePositions = await client.getPositions();

  for (const { symbol, side } of positionsToFix) {
    console.log(`${"=".repeat(60)}`);
    console.log(`📍 ${symbol} ${side}\n`);

    // Find DB position
    const dbPosition = await db
      .select()
      .from(positions)
      .where(and(
        eq(positions.symbol, symbol),
        eq(positions.side, side),
        eq(positions.status, "OPEN")
      ))
      .limit(1);

    if (dbPosition.length === 0) {
      console.log(`⚠️  No DB position found, skipping\n`);
      continue;
    }

    const position = dbPosition[0];

    // Find LIVE exchange position
    const livePosition = exchangePositions.find(pos => {
      const matchesSymbol = pos.symbol === symbol;
      const hasPosition = parseFloat(pos.positionAmt) !== 0;

      if (pos.positionSide && pos.positionSide !== "BOTH") {
        return matchesSymbol && hasPosition && pos.positionSide === side;
      }

      const isLong = parseFloat(pos.positionAmt) > 0;
      const matchesSide = (side === "LONG" && isLong) || (side === "SHORT" && !isLong);
      return matchesSymbol && hasPosition && matchesSide;
    });

    if (!livePosition) {
      console.error(`❌ Position not found on exchange, skipping\n`);
      continue;
    }

    const liveEntryPrice = parseFloat(livePosition.entryPrice);
    const livePositionSize = Math.abs(parseFloat(livePosition.positionAmt));
    const liveMarkPrice = parseFloat(livePosition.markPrice);

    console.log(`✅ Found LIVE exchange position:`);
    console.log(`   Entry Price: $${liveEntryPrice.toFixed(4)}`);
    console.log(`   Position Size: ${livePositionSize}`);
    console.log(`   Mark Price: $${liveMarkPrice.toFixed(4)}\n`);

    // Get strategy config
    const strategyConfigResults = await db
      .select()
      .from(assetStrategyConfig)
      .where(eq(assetStrategyConfig.symbol, symbol))
      .limit(1);
    const strategyConfig = strategyConfigResults[0];

    if (!strategyConfig) {
      console.error(`❌ No strategy config found, skipping\n`);
      continue;
    }

    const tpPercent = parseFloat(strategyConfig.takeProfitPercent);
    const slPercent = parseFloat(strategyConfig.stopLossPercent);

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

    takeProfitPrice = roundPriceToTickSize(symbol, takeProfitPrice);
    stopLossPrice = roundPriceToTickSize(symbol, stopLossPrice);

    console.log(`📊 Calculated from LIVE entry (TP=${tpPercent}%, SL=${slPercent}%):`);
    console.log(`   TP: $${takeProfitPrice.toFixed(4)}`);
    console.log(`   SL: $${stopLossPrice.toFixed(4)}\n`);

    // Place orders
    const closeSide = side === "LONG" ? "SELL" : "BUY";
    const qtyPrecision = getSymbolPrecision(symbol);
    const quantity = livePositionSize.toFixed(qtyPrecision);

    console.log(`📝 Placing TP/SL orders...`);

    // Place Take Profit
    const tpOrderParams: any = {
      symbol,
      side: closeSide,
      type: "TAKE_PROFIT",
      quantity,
      price: takeProfitPrice.toString(),
      stopPrice: takeProfitPrice.toString(),
      timeInForce: "GTC",
    };

    if (hedgeModeEnabled) {
      tpOrderParams.positionSide = side;
    } else {
      tpOrderParams.reduceOnly = true;
    }

    try {
      const tpOrder = await client.placeOrder(tpOrderParams);
      console.log(`   ✅ TP order placed: ${tpOrder.orderId}`);

      // Place Stop Loss
      const slOrderParams: any = {
        symbol,
        side: closeSide,
        type: "STOP_MARKET",
        quantity,
        stopPrice: stopLossPrice.toString(),
        timeInForce: "GTC",
      };

      if (hedgeModeEnabled) {
        slOrderParams.positionSide = side;
      } else {
        slOrderParams.reduceOnly = true;
      }

      const slOrder = await client.placeOrder(slOrderParams);
      console.log(`   ✅ SL order placed: ${slOrder.orderId}\n`);

      // Update database
      console.log(`💾 Updating database...`);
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
        .where(eq(positions.id, position.id));

      console.log(`✅ Database updated\n`);
    } catch (error: any) {
      console.error(`❌ Failed to place orders: ${error.message}\n`);
    }
  }

  console.log("=".repeat(60));
  console.log("✅ DONE!\n");

  process.exit(0);
}

addMissingOrders().catch((error) => {
  console.error("❌ Fatal error:", error);
  process.exit(1);
});
