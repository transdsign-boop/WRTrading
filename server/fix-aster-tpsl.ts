import { db } from "./db";
import { positions, apiCredentials, tradingConfig } from "@shared/schema";
import { eq } from "drizzle-orm";
import { AsterClient } from "./aster-client";

async function fixAsterTpSl() {
  console.log("=== FIXING ASTER TP/SL ORDERS ===\n");

  // Get credentials
  const credsList = await db.select().from(apiCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);

  // Get hedge mode setting
  const configList = await db.select().from(tradingConfig).limit(1);
  const hedgeModeEnabled = configList.length > 0 ? configList[0].hedgeModeEnabled : false;
  console.log(`Hedge mode: ${hedgeModeEnabled ? "ENABLED" : "DISABLED"}\n`);

  // Get ASTER positions
  const allPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "OPEN"));

  const asterPositions = allPositions.filter(p => p.symbol === "ASTERUSDT");

  console.log(`Found ${asterPositions.length} ASTER position(s)\n`);

  for (const pos of asterPositions) {
    console.log(`\n📍 ${pos.symbol} ${pos.side}`);
    console.log(`   Entry: $${pos.entryPrice}`);
    console.log(`   Size: ${pos.currentSize}`);

    // Step 1: Clear stale order IDs from database
    console.log(`\n   Clearing stale order IDs...`);
    await db
      .update(positions)
      .set({
        takeProfitOrderId: null,
        stopLossOrderId: null,
      })
      .where(eq(positions.id, pos.id));
    console.log(`   ✅ Cleared`);

    // Step 2: RECALCULATE TP/SL from actual entry price (ignore wrong DB values)
    const priceData = await client.getCurrentPrice(pos.symbol);
    const currentPrice = parseFloat(priceData.price);
    const entryPrice = parseFloat(pos.entryPrice);

    // Get strategy config for TP/SL percentages
    const { assetStrategyConfig } = await import("@shared/schema");
    const strategyList = await db.select().from(assetStrategyConfig).where(eq(assetStrategyConfig.symbol, pos.symbol)).limit(1);
    const tpPercent = strategyList.length > 0 ? parseFloat(strategyList[0].takeProfitPercent) : 1.0;
    const slPercent = strategyList.length > 0 ? parseFloat(strategyList[0].stopLossPercent) : 20.0;

    // RECALCULATE from actual entry price
    let tpPriceTarget: number;
    let slPriceTarget: number;

    if (pos.side === "LONG") {
      tpPriceTarget = entryPrice * (1 + tpPercent / 100);
      slPriceTarget = entryPrice * (1 - slPercent / 100);
    } else {
      // SHORT
      tpPriceTarget = entryPrice * (1 - tpPercent / 100);
      slPriceTarget = entryPrice * (1 + slPercent / 100);
    }

    console.log(`\n   Entry Price: $${entryPrice.toFixed(5)}`);
    console.log(`   Current Price: $${currentPrice.toFixed(5)}`);
    console.log(`   TP Target (${tpPercent}%): $${tpPriceTarget.toFixed(5)}`);
    console.log(`   SL Target (${slPercent}%): $${slPriceTarget.toFixed(5)}`);

    // Step 3: Check if we can place orders
    let canPlaceTP = false;
    let canPlaceSL = false;

    if (pos.side === "LONG") {
      canPlaceTP = currentPrice < tpPriceTarget;
      canPlaceSL = currentPrice > slPriceTarget;
    } else {
      // SHORT
      canPlaceTP = currentPrice > tpPriceTarget;
      canPlaceSL = currentPrice < slPriceTarget;
    }

    console.log(`\n   TP placeable: ${canPlaceTP ? "✅" : "❌"}`);
    console.log(`   SL placeable: ${canPlaceSL ? "✅" : "❌"}`);

    if (!canPlaceTP && !canPlaceSL) {
      console.log(`\n   ⚠️  Cannot place either order - price has moved too much`);
      console.log(`   💡 Consider closing position manually`);
      continue;
    }

    // Step 4: Get exchange precision
    const exchangeInfo = await client.getExchangeInfo();
    const symbolInfo = exchangeInfo.symbols.find((s: any) => s.symbol === pos.symbol);
    if (!symbolInfo) {
      console.error(`   ❌ Symbol not found in exchange info`);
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

    const tpPrice = roundPrice(tpPriceTarget);
    const slPrice = roundPrice(slPriceTarget);
    const quantity = parseFloat(parseFloat(pos.currentSize).toFixed(qtyPrecision));
    const closeSide = pos.side === "LONG" ? "SELL" : "BUY";

    let tpOrderId: string | null = null;
    let slOrderId: string | null = null;

    // Step 5: Place TP order if possible
    if (canPlaceTP) {
      console.log(`\n   Placing TP order at $${tpPrice}...`);
      const tpOrderParams: any = {
        symbol: pos.symbol,
        side: closeSide,
        type: "TAKE_PROFIT",
        quantity: quantity.toString(),
        price: tpPrice.toString(),
        stopPrice: tpPrice.toString(),
        timeInForce: "GTC",
      };

      if (hedgeModeEnabled) {
        tpOrderParams.positionSide = pos.side;
      } else {
        tpOrderParams.reduceOnly = true;
      }

      try {
        const tpOrder = await client.placeOrder(tpOrderParams);
        tpOrderId = tpOrder.orderId.toString();
        console.log(`   ✅ TP order placed: ${tpOrderId}`);
      } catch (error: any) {
        console.error(`   ❌ TP failed: ${error.message}`);
      }
    }

    // Step 6: Place SL order if possible
    if (canPlaceSL) {
      console.log(`\n   Placing SL order at $${slPrice}...`);
      const slOrderParams: any = {
        symbol: pos.symbol,
        side: closeSide,
        type: "STOP_MARKET",
        quantity: quantity.toString(),
        stopPrice: slPrice.toString(),
        timeInForce: "GTC",
      };

      if (hedgeModeEnabled) {
        slOrderParams.positionSide = pos.side;
      } else {
        slOrderParams.reduceOnly = true;
      }

      try {
        const slOrder = await client.placeOrder(slOrderParams);
        slOrderId = slOrder.orderId.toString();
        console.log(`   ✅ SL order placed: ${slOrderId}`);
      } catch (error: any) {
        console.error(`   ❌ SL failed: ${error.message}`);
      }
    }

    // Step 7: Update database with corrected TP/SL values AND order IDs
    if (tpOrderId || slOrderId) {
      await db
        .update(positions)
        .set({
          takeProfitOrderId: tpOrderId,
          stopLossOrderId: slOrderId,
          takeProfitPrice: tpPriceTarget.toString(),
          stopLossPrice: slPriceTarget.toString(),
        })
        .where(eq(positions.id, pos.id));
      console.log(`\n   ✅ Database updated with corrected TP/SL values`);
    }
  }

  console.log(`\n\n✅ Done fixing ASTER positions`);
  process.exit(0);
}

fixAsterTpSl().catch((error) => {
  console.error("❌ Error:", error);
  process.exit(1);
});
