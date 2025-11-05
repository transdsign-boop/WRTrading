import { db } from "./db";
import { positions, apiCredentials } from "@shared/schema";
import { eq, and } from "drizzle-orm";
import { AsterClient } from "./aster-client";

// Cache for precision data
const symbolPrecisionCache: Record<string, number> = {};
const pricePrecisionCache: Record<string, number> = {};
const priceTickSizeCache: Record<string, number> = {};

async function fetchExchangeInfo(client: AsterClient): Promise<void> {
  try {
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
  } catch (error: any) {
    console.error('⚠️  Failed to fetch exchange info:', error.message);
  }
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

function getSymbolPrecision(symbol: string): number {
  return symbolPrecisionCache[symbol] ?? 5;
}

async function fixXrpPosition() {
  console.log("=== FIXING XRPUSDT POSITION WITH LIVE EXCHANGE DATA ===\n");

  // Get credentials
  const credsList = await db.select().from(apiCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);

  // Fetch exchange info for precision data
  await fetchExchangeInfo(client);

  // Get XRPUSDT position from DB
  const xrpPosition = await db
    .select()
    .from(positions)
    .where(and(
      eq(positions.symbol, "XRPUSDT"),
      eq(positions.status, "OPEN")
    ))
    .limit(1);

  if (xrpPosition.length === 0) {
    console.log("No open XRPUSDT position found");
    process.exit(0);
  }

  const position = xrpPosition[0];

  console.log(`📍 Found DB position: ${position.symbol} ${position.side}`);
  console.log(`   DB Entry Price: $${position.entryPrice}`);
  console.log(`   DB Position Size: ${position.currentSize}`);
  console.log(`   DB TP: $${position.takeProfitPrice}`);
  console.log(`   DB SL: $${position.stopLossPrice}\n`);

  // Fetch LIVE position from exchange
  console.log("📡 Fetching LIVE position from exchange...\n");
  const exchangePositions = await client.getPositions();

  const livePosition = exchangePositions.find(pos => {
    const matchesSymbol = pos.symbol === position.symbol;
    const hasPosition = parseFloat(pos.positionAmt) !== 0;

    // In hedge mode, match position side
    if (pos.positionSide && pos.positionSide !== "BOTH") {
      return matchesSymbol && hasPosition && pos.positionSide === position.side;
    }

    // In one-way mode, match by position amount direction
    const isLong = parseFloat(pos.positionAmt) > 0;
    const matchesSide = (position.side === "LONG" && isLong) || (position.side === "SHORT" && !isLong);
    return matchesSymbol && hasPosition && matchesSide;
  });

  if (!livePosition) {
    console.error("❌ XRPUSDT position not found on exchange!");
    process.exit(1);
  }

  const liveEntryPrice = parseFloat(livePosition.entryPrice);
  const livePositionSize = Math.abs(parseFloat(livePosition.positionAmt));
  const liveMarkPrice = parseFloat(livePosition.markPrice);

  console.log(`✅ Found LIVE exchange position:`);
  console.log(`   Entry Price: $${liveEntryPrice.toFixed(4)}`);
  console.log(`   Position Size: ${livePositionSize}`);
  console.log(`   Mark Price: $${liveMarkPrice.toFixed(4)}\n`);

  // Get strategy config
  const strategyConfigResults = await db.query.assetStrategyConfigs.findFirst({
    where: (configs, { eq }) => eq(configs.symbol, position.symbol)
  });

  if (!strategyConfigResults) {
    console.error("❌ No strategy config found for XRPUSDT");
    process.exit(1);
  }

  const tpPercent = parseFloat(strategyConfigResults.takeProfitPercent);
  const slPercent = parseFloat(strategyConfigResults.stopLossPercent);

  console.log(`📊 Strategy: TP=${tpPercent}%, SL=${slPercent}%\n`);

  // Calculate TP/SL from LIVE entry price
  let takeProfitPrice: number;
  let stopLossPrice: number;

  if (position.side === "LONG") {
    takeProfitPrice = liveEntryPrice * (1 + tpPercent / 100);
    stopLossPrice = liveEntryPrice * (1 - slPercent / 100);
  } else {
    // SHORT
    takeProfitPrice = liveEntryPrice * (1 - tpPercent / 100);
    stopLossPrice = liveEntryPrice * (1 + slPercent / 100);
  }

  // Round to correct precision
  takeProfitPrice = roundPriceToTickSize(position.symbol, takeProfitPrice);
  stopLossPrice = roundPriceToTickSize(position.symbol, stopLossPrice);

  console.log(`📝 Calculated TP/SL from LIVE entry price:`);
  console.log(`   TP: $${takeProfitPrice.toFixed(4)}`);
  console.log(`   SL: $${stopLossPrice.toFixed(4)}\n`);

  // Validate that orders won't immediately trigger
  if (position.side === "SHORT") {
    if (takeProfitPrice >= liveMarkPrice) {
      console.error(`❌ TP price $${takeProfitPrice} >= mark price $${liveMarkPrice} - would trigger immediately!`);
      console.error(`   Position might be in profit already or entry price is wrong`);
      process.exit(1);
    }
    if (stopLossPrice <= liveMarkPrice) {
      console.error(`❌ SL price $${stopLossPrice} <= mark price $${liveMarkPrice} - would trigger immediately!`);
      console.error(`   Position might be in loss already`);
      process.exit(1);
    }
  } else {
    // LONG
    if (takeProfitPrice <= liveMarkPrice) {
      console.error(`❌ TP price $${takeProfitPrice} <= mark price $${liveMarkPrice} - would trigger immediately!`);
      process.exit(1);
    }
    if (stopLossPrice >= liveMarkPrice) {
      console.error(`❌ SL price $${stopLossPrice} >= mark price $${liveMarkPrice} - would trigger immediately!`);
      process.exit(1);
    }
  }

  console.log("✅ TP/SL prices validated - won't trigger immediately\n");

  // Clean up any existing orders
  console.log("🗑️  Cancelling any existing TP/SL orders...");
  const openOrders = await client.getOpenOrders(position.symbol);
  const tpSlOrders = openOrders.filter(
    order => order.type === "TAKE_PROFIT" || order.type === "STOP_MARKET" || order.type === "STOP"
  );

  for (const order of tpSlOrders) {
    try {
      await client.cancelOrder({ symbol: position.symbol, orderId: order.orderId });
      console.log(`   ✅ Cancelled ${order.type} order ${order.orderId}`);
    } catch (error: any) {
      console.warn(`   ⚠️  Failed to cancel order ${order.orderId}: ${error.message}`);
    }
  }

  // Get trading config for hedge mode
  const tradingConfigResults = await db.query.tradingConfig.findFirst();
  const hedgeModeEnabled = tradingConfigResults?.hedgeModeEnabled ?? false;

  // Place new orders
  console.log("\n📝 Placing new TP/SL orders...");

  const closeSide = position.side === "LONG" ? "SELL" : "BUY";
  const qtyPrecision = getSymbolPrecision(position.symbol);
  const quantity = livePositionSize.toFixed(qtyPrecision);

  // Place Take Profit order
  const tpOrderParams: any = {
    symbol: position.symbol,
    side: closeSide,
    type: "TAKE_PROFIT",
    quantity,
    price: takeProfitPrice.toString(),
    stopPrice: takeProfitPrice.toString(),
    timeInForce: "GTC",
  };

  if (hedgeModeEnabled) {
    tpOrderParams.positionSide = position.side;
  } else {
    tpOrderParams.reduceOnly = true;
  }

  const tpOrder = await client.placeOrder(tpOrderParams);
  console.log(`   ✅ TP order placed: ${tpOrder.orderId}`);

  // Place Stop Loss order
  const slOrderParams: any = {
    symbol: position.symbol,
    side: closeSide,
    type: "STOP_MARKET",
    quantity,
    stopPrice: stopLossPrice.toString(),
    timeInForce: "GTC",
  };

  if (hedgeModeEnabled) {
    slOrderParams.positionSide = position.side;
  } else {
    slOrderParams.reduceOnly = true;
  }

  const slOrder = await client.placeOrder(slOrderParams);
  console.log(`   ✅ SL order placed: ${slOrder.orderId}\n`);

  // Update database with LIVE exchange data
  console.log("💾 Updating database with LIVE exchange data...");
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

  console.log("\n✅ XRPUSDT POSITION FIXED!\n");

  process.exit(0);
}

fixXrpPosition().catch((error) => {
  console.error("❌ Fatal error:", error);
  process.exit(1);
});
