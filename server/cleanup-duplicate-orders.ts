import { db } from "./db";
import { positions, apiCredentials } from "@shared/schema";
import { eq } from "drizzle-orm";
import { AsterClient } from "./aster-client";

// Cache for precision data
const symbolPrecisionCache: Record<string, number> = {};
const pricePrecisionCache: Record<string, number> = {};
const priceTickSizeCache: Record<string, number> = {};

/**
 * Fetch exchange info and cache precision values
 */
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

    console.log(`✅ Loaded precision data for ${Object.keys(symbolPrecisionCache).length} symbols\n`);
  } catch (error: any) {
    console.error('⚠️  Failed to fetch exchange info:', error.message);
  }
}

/**
 * Get quantity precision for a symbol
 */
function getSymbolPrecision(symbol: string): number {
  return symbolPrecisionCache[symbol] ?? 5;
}

/**
 * Get price precision for a symbol
 */
function getPricePrecision(symbol: string): number {
  return pricePrecisionCache[symbol] ?? 4;
}

/**
 * Round price to valid tick size
 */
function roundPriceToTickSize(symbol: string, price: number): number {
  const tickSize = priceTickSizeCache[symbol];
  const precision = getPricePrecision(symbol);

  if (!tickSize) {
    return parseFloat(price.toFixed(precision));
  }

  const rounded = Math.round(price / tickSize) * tickSize;
  return parseFloat(rounded.toFixed(precision));
}

/**
 * Clean up duplicate TP/SL orders
 * For each open position, cancel ALL TP/SL orders and recreate exactly 1 TP and 1 SL
 */
async function cleanupDuplicateOrders() {
  console.log("=== CLEANING UP DUPLICATE TP/SL ORDERS ===\n");

  // Get credentials
  const credsList = await db.select().from(apiCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);

  // Fetch exchange info for precision data
  await fetchExchangeInfo(client);

  // Get all open positions
  const openPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "OPEN"));

  console.log(`Found ${openPositions.length} open position(s)\n`);

  if (openPositions.length === 0) {
    console.log("No open positions to clean up");
    process.exit(0);
  }

  let totalOrdersCancelled = 0;
  let totalOrdersCreated = 0;

  for (const position of openPositions) {
    console.log(`\n${"=".repeat(60)}`);
    console.log(`📍 ${position.symbol} ${position.side}`);
    console.log(`   Position Size: ${position.currentSize}`);
    console.log(`   Entry Price: $${position.entryPrice}`);
    console.log(`   Target TP: $${position.takeProfitPrice}`);
    console.log(`   Target SL: $${position.stopLossPrice}`);

    try {
      // 1. Get ALL open orders for this symbol
      const openOrders = await client.getOpenOrders(position.symbol);
      console.log(`\n   Found ${openOrders.length} total open order(s)`);

      // 2. Find TP/SL orders
      const tpSlOrders = openOrders.filter(
        order => order.type === "TAKE_PROFIT" || order.type === "STOP_MARKET" || order.type === "STOP"
      );

      if (tpSlOrders.length > 0) {
        console.log(`   Found ${tpSlOrders.length} TP/SL order(s) to cancel:`);
        for (const order of tpSlOrders) {
          console.log(`     - Order ${order.orderId}: ${order.type} ${order.side} @ ${order.stopPrice || order.price}`);
        }

        // 3. Cancel ALL TP/SL orders
        console.log(`\n   🗑️  Cancelling all TP/SL orders...`);
        const cancelPromises = tpSlOrders.map(order =>
          client.cancelOrder({ symbol: position.symbol, orderId: order.orderId })
            .then(() => {
              console.log(`     ✅ Cancelled ${order.type} order ${order.orderId}`);
              totalOrdersCancelled++;
            })
            .catch(error => {
              console.warn(`     ⚠️  Failed to cancel order ${order.orderId}: ${error.message}`);
            })
        );

        await Promise.all(cancelPromises);
      } else {
        console.log(`   No TP/SL orders to cancel`);
      }

      // 4. Place exactly 1 TP and 1 SL order
      console.log(`\n   📝 Placing new TP/SL orders...`);

      const closeSide = position.side === "LONG" ? "SELL" : "BUY";

      // Round quantity and prices to correct precision
      const qtyPrecision = getSymbolPrecision(position.symbol);
      const quantity = parseFloat(position.currentSize).toFixed(qtyPrecision);
      const tpPrice = roundPriceToTickSize(position.symbol, parseFloat(position.takeProfitPrice));
      const slPrice = roundPriceToTickSize(position.symbol, parseFloat(position.stopLossPrice));

      // Get trading config for hedge mode
      const tradingConfigResults = await db.query.tradingConfig.findFirst();
      const hedgeModeEnabled = tradingConfigResults?.hedgeModeEnabled ?? false;

      // Place Take Profit order
      const tpOrderParams: any = {
        symbol: position.symbol,
        side: closeSide,
        type: "TAKE_PROFIT",
        quantity,
        price: tpPrice.toString(),
        stopPrice: tpPrice.toString(),
        timeInForce: "GTC",
      };

      if (hedgeModeEnabled) {
        tpOrderParams.positionSide = position.side;
      } else {
        tpOrderParams.reduceOnly = true;
      }

      const tpOrder = await client.placeOrder(tpOrderParams);
      console.log(`     ✅ TP order placed: ${tpOrder.orderId}`);
      totalOrdersCreated++;

      // Place Stop Loss order
      const slOrderParams: any = {
        symbol: position.symbol,
        side: closeSide,
        type: "STOP_MARKET",
        quantity,
        stopPrice: slPrice.toString(),
        timeInForce: "GTC",
      };

      if (hedgeModeEnabled) {
        slOrderParams.positionSide = position.side;
      } else {
        slOrderParams.reduceOnly = true;
      }

      const slOrder = await client.placeOrder(slOrderParams);
      console.log(`     ✅ SL order placed: ${slOrder.orderId}`);
      totalOrdersCreated++;

      // 5. Update position in database with new order IDs
      await db
        .update(positions)
        .set({
          takeProfitOrderId: tpOrder.orderId.toString(),
          stopLossOrderId: slOrder.orderId.toString(),
        })
        .where(eq(positions.id, position.id));

      console.log(`\n   ✅ Position ${position.symbol} cleaned up successfully`);

    } catch (error: any) {
      console.error(`\n   ❌ Error cleaning up ${position.symbol}:`, error.message);
    }
  }

  console.log(`\n${"=".repeat(60)}`);
  console.log("=== CLEANUP COMPLETE ===");
  console.log(`Total orders cancelled: ${totalOrdersCancelled}`);
  console.log(`Total orders created: ${totalOrdersCreated}`);
  console.log(`\nExpected final state: ${openPositions.length} positions × 2 orders = ${openPositions.length * 2} orders`);

  process.exit(0);
}

cleanupDuplicateOrders().catch((error) => {
  console.error("❌ Fatal error:", error);
  process.exit(1);
});
