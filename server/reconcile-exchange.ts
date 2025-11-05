import { db } from "./db";
import { positions, apiCredentials, tradingConfig, assetStrategyConfig } from "@shared/schema";
import { eq, and } from "drizzle-orm";
import { AsterClient } from "./aster-client";

interface ExchangePosition {
  symbol: string;
  positionSide: string;
  positionAmt: string;
  entryPrice: string;
  markPrice: string;
}

interface ExchangeOrder {
  orderId: number;
  symbol: string;
  type: string;
  side: string;
  positionSide?: string;
  price?: string;
  stopPrice?: string;
  origQty: string;
  status: string;
}

async function reconcileExchange() {
  console.log("🔄 EXCHANGE RECONCILIATION STARTING...\n");
  console.log("=" .repeat(60));

  // Get credentials
  const credsList = await db.select().from(apiCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);

  // Get trading config
  const configList = await db.select().from(tradingConfig).limit(1);
  const hedgeModeEnabled = configList.length > 0 ? configList[0].hedgeModeEnabled : false;
  console.log(`\n📋 Hedge Mode: ${hedgeModeEnabled ? "ENABLED" : "DISABLED"}\n`);

  // STEP 1: Get all positions from exchange
  console.log("=" .repeat(60));
  console.log("STEP 1: Fetching positions from exchange...\n");

  const exchangePositions: ExchangePosition[] = await client.getPositions();
  const activeExchangePositions = exchangePositions.filter(p => parseFloat(p.positionAmt) !== 0);

  console.log(`Found ${activeExchangePositions.length} active position(s) on exchange:\n`);
  for (const pos of activeExchangePositions) {
    const size = parseFloat(pos.positionAmt);
    const side = size > 0 ? "LONG" : "SHORT";
    console.log(`  • ${pos.symbol} ${side}: ${Math.abs(size)} @ $${pos.entryPrice}`);
  }

  // STEP 2: Get all open orders from exchange
  console.log("\n" + "=".repeat(60));
  console.log("STEP 2: Fetching all open orders from exchange...\n");

  const allOpenOrders: ExchangeOrder[] = [];
  for (const pos of activeExchangePositions) {
    try {
      const orders = await client.getAllOrders({ symbol: pos.symbol });
      const openOrders = orders.filter((o: any) => o.status === "NEW");
      allOpenOrders.push(...openOrders);
    } catch (error: any) {
      console.error(`  ⚠️  Failed to get orders for ${pos.symbol}: ${error.message}`);
    }
  }

  console.log(`Found ${allOpenOrders.length} open order(s) on exchange\n`);

  // STEP 3: Get all positions from database
  console.log("=".repeat(60));
  console.log("STEP 3: Fetching positions from database...\n");

  const dbPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "OPEN"));

  console.log(`Found ${dbPositions.length} open position(s) in database\n`);

  // STEP 4: Cancel orphaned orders (orders not linked to any DB position)
  console.log("=".repeat(60));
  console.log("STEP 4: Cleaning up orphaned orders...\n");

  const validOrderIds = new Set<string>();
  for (const pos of dbPositions) {
    if (pos.takeProfitOrderId) validOrderIds.add(pos.takeProfitOrderId);
    if (pos.stopLossOrderId) validOrderIds.add(pos.stopLossOrderId);
  }

  let canceledCount = 0;
  for (const order of allOpenOrders) {
    if (!validOrderIds.has(order.orderId.toString())) {
      try {
        await client.cancelOrder({ symbol: order.symbol, orderId: order.orderId });
        console.log(`  ✅ Canceled orphaned order: ${order.symbol} ${order.type} #${order.orderId}`);
        canceledCount++;
      } catch (error: any) {
        console.error(`  ❌ Failed to cancel order #${order.orderId}: ${error.message}`);
      }
    }
  }

  if (canceledCount === 0) {
    console.log("  ✅ No orphaned orders found");
  } else {
    console.log(`\n  📊 Canceled ${canceledCount} orphaned order(s)`);
  }

  // STEP 5: Reconcile each position
  console.log("\n" + "=".repeat(60));
  console.log("STEP 5: Reconciling positions with exchange data...\n");

  for (const dbPos of dbPositions) {
    console.log(`\n${"─".repeat(60)}`);
    console.log(`📍 ${dbPos.symbol} ${dbPos.side}`);
    console.log(`${"─".repeat(60)}`);

    // Find corresponding exchange position
    const exPos = activeExchangePositions.find(p => {
      if (!hedgeModeEnabled) {
        return p.symbol === dbPos.symbol;
      } else {
        const exSide = parseFloat(p.positionAmt) > 0 ? "LONG" : "SHORT";
        return p.symbol === dbPos.symbol && exSide === dbPos.side;
      }
    });

    if (!exPos) {
      console.log("  ⚠️  Position not found on exchange - may have been closed");
      console.log("  💡 Marking as closed in database...");
      await db
        .update(positions)
        .set({ status: "CLOSED" })
        .where(eq(positions.id, dbPos.id));
      continue;
    }

    // Get actual entry price from exchange
    const actualEntryPrice = parseFloat(exPos.entryPrice);
    const actualSize = Math.abs(parseFloat(exPos.positionAmt));
    const dbEntryPrice = parseFloat(dbPos.entryPrice);

    console.log(`\n  Database Entry: $${dbEntryPrice.toFixed(5)}`);
    console.log(`  Exchange Entry: $${actualEntryPrice.toFixed(5)}`);
    console.log(`  Exchange Size:  ${actualSize}`);

    // Get strategy config for this symbol
    const strategyList = await db
      .select()
      .from(assetStrategyConfig)
      .where(eq(assetStrategyConfig.symbol, dbPos.symbol))
      .limit(1);

    const tpPercent = strategyList.length > 0 ? parseFloat(strategyList[0].takeProfitPercent) : 1.0;
    const slPercent = strategyList.length > 0 ? parseFloat(strategyList[0].stopLossPercent) : 20.0;

    // Calculate CORRECT TP/SL from actual exchange entry price
    let correctTpPrice: number;
    let correctSlPrice: number;

    if (dbPos.side === "LONG") {
      correctTpPrice = actualEntryPrice * (1 + tpPercent / 100);
      correctSlPrice = actualEntryPrice * (1 - slPercent / 100);
    } else {
      // SHORT
      correctTpPrice = actualEntryPrice * (1 - tpPercent / 100);
      correctSlPrice = actualEntryPrice * (1 + slPercent / 100);
    }

    console.log(`\n  Correct TP (${tpPercent}%): $${correctTpPrice.toFixed(5)}`);
    console.log(`  Correct SL (${slPercent}%): $${correctSlPrice.toFixed(5)}`);

    // Cancel existing TP/SL orders
    const ordersToCancelIds: number[] = [];
    if (dbPos.takeProfitOrderId) {
      ordersToCancelIds.push(parseInt(dbPos.takeProfitOrderId));
    }
    if (dbPos.stopLossOrderId) {
      ordersToCancelIds.push(parseInt(dbPos.stopLossOrderId));
    }

    if (ordersToCancelIds.length > 0) {
      console.log(`\n  🗑️  Canceling old TP/SL orders...`);
      for (const orderId of ordersToCancelIds) {
        try {
          await client.cancelOrder({ symbol: dbPos.symbol, orderId });
          console.log(`    ✅ Canceled order #${orderId}`);
        } catch (error: any) {
          console.log(`    ⚠️  Order #${orderId} may already be canceled: ${error.message}`);
        }
      }
    }

    // Get current market price
    const priceData = await client.getCurrentPrice(dbPos.symbol);
    const currentPrice = parseFloat(priceData.price);

    console.log(`\n  Current Price: $${currentPrice.toFixed(5)}`);

    // Check if we can place orders
    let canPlaceTP = false;
    let canPlaceSL = false;

    if (dbPos.side === "LONG") {
      canPlaceTP = currentPrice < correctTpPrice;
      canPlaceSL = currentPrice > correctSlPrice;
    } else {
      canPlaceTP = currentPrice > correctTpPrice;
      canPlaceSL = currentPrice < correctSlPrice;
    }

    console.log(`\n  TP placeable: ${canPlaceTP ? "✅" : "❌"}`);
    console.log(`  SL placeable: ${canPlaceSL ? "✅" : "❌"}`);

    if (!canPlaceTP && !canPlaceSL) {
      console.log(`\n  ⚠️  Cannot place either order - price has moved too much`);
      console.log(`  💡 Consider closing this position manually`);
      continue;
    }

    // Get exchange info for precision
    const exchangeInfo = await client.getExchangeInfo();
    const symbolInfo = exchangeInfo.symbols.find((s: any) => s.symbol === dbPos.symbol);
    if (!symbolInfo) {
      console.error(`  ❌ Symbol not found in exchange info`);
      continue;
    }

    const qtyPrecision = symbolInfo.quantityPrecision;
    const pricePrecision = symbolInfo.pricePrecision;
    const priceFilter = symbolInfo.filters.find((f: any) => f.filterType === "PRICE_FILTER");
    const tickSize = priceFilter?.tickSize ? parseFloat(priceFilter.tickSize) : null;

    const roundPrice = (price: number): number => {
      if (tickSize) {
        const rounded = Math.round(price / tickSize) * tickSize;
        return parseFloat(rounded.toFixed(pricePrecision));
      }
      return parseFloat(price.toFixed(pricePrecision));
    };

    const tpPrice = roundPrice(correctTpPrice);
    const slPrice = roundPrice(correctSlPrice);
    const quantity = parseFloat(actualSize.toFixed(qtyPrecision));
    const closeSide = dbPos.side === "LONG" ? "SELL" : "BUY";

    let newTpOrderId: string | null = null;
    let newSlOrderId: string | null = null;

    // Place new TP order
    if (canPlaceTP) {
      console.log(`\n  📝 Placing new TP order at $${tpPrice}...`);
      const tpOrderParams: any = {
        symbol: dbPos.symbol,
        side: closeSide,
        type: "TAKE_PROFIT",
        quantity: quantity.toString(),
        price: tpPrice.toString(),
        stopPrice: tpPrice.toString(),
        timeInForce: "GTC",
      };

      if (hedgeModeEnabled) {
        tpOrderParams.positionSide = dbPos.side;
      } else {
        tpOrderParams.reduceOnly = true;
      }

      try {
        const tpOrder = await client.placeOrder(tpOrderParams);
        newTpOrderId = tpOrder.orderId.toString();
        console.log(`    ✅ TP order placed: #${newTpOrderId}`);
      } catch (error: any) {
        console.error(`    ❌ TP failed: ${error.message}`);
      }
    }

    // Place new SL order
    if (canPlaceSL) {
      console.log(`\n  📝 Placing new SL order at $${slPrice}...`);
      const slOrderParams: any = {
        symbol: dbPos.symbol,
        side: closeSide,
        type: "STOP_MARKET",
        quantity: quantity.toString(),
        stopPrice: slPrice.toString(),
        timeInForce: "GTC",
      };

      if (hedgeModeEnabled) {
        slOrderParams.positionSide = dbPos.side;
      } else {
        slOrderParams.reduceOnly = true;
      }

      try {
        const slOrder = await client.placeOrder(slOrderParams);
        newSlOrderId = slOrder.orderId.toString();
        console.log(`    ✅ SL order placed: #${newSlOrderId}`);
      } catch (error: any) {
        console.error(`    ❌ SL failed: ${error.message}`);
      }
    }

    // Update database with correct values
    if (newTpOrderId || newSlOrderId) {
      await db
        .update(positions)
        .set({
          entryPrice: actualEntryPrice.toString(),
          currentSize: actualSize.toString(),
          takeProfitPrice: correctTpPrice.toString(),
          stopLossPrice: correctSlPrice.toString(),
          takeProfitOrderId: newTpOrderId,
          stopLossOrderId: newSlOrderId,
        })
        .where(eq(positions.id, dbPos.id));

      console.log(`\n  ✅ Database updated with correct values`);
    }
  }

  console.log("\n" + "=".repeat(60));
  console.log("✅ RECONCILIATION COMPLETE");
  console.log("=".repeat(60));
  process.exit(0);
}

reconcileExchange().catch((error) => {
  console.error("❌ Reconciliation error:", error);
  process.exit(1);
});
