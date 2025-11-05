import { db } from "./db";
import { positions } from "@shared/schema";
import { eq } from "drizzle-orm";
import { AsterClient } from "./aster-client";

/**
 * Safely place TP/SL orders by checking current market price first
 */
async function placeTpSlSafe() {
  console.log("🔄 Placing TP/SL orders safely...\n");

  // Get orphaned positions
  const openPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "OPEN"));

  const orphaned = openPositions.filter(
    (p) => !p.takeProfitOrderId && !p.stopLossOrderId
  );

  if (orphaned.length === 0) {
    console.log("✅ No orphaned positions found");
    process.exit(0);
  }

  // Get credentials from database
  const { asterCredentials, tradingConfig: tradingConfigs } = await import("@shared/schema");
  const credsList = await db.select().from(asterCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);
  const configList = await db.select().from(tradingConfigs).limit(1);
  const hedgeModeEnabled = configList.length > 0 ? configList[0].hedgeModeEnabled : false;

  for (const pos of orphaned) {
    console.log(`\n📍 ${pos.symbol} ${pos.side}`);

    // Get current market price
    try {
      const priceData = await client.getCurrentPrice(pos.symbol);
      const currentPrice = parseFloat(priceData.price);
      const entryPrice = parseFloat(pos.entryPrice);
      const tpPrice = parseFloat(pos.takeProfitPrice);
      const slPrice = parseFloat(pos.stopLossPrice);

      console.log(`   Entry: $${entryPrice.toFixed(4)}`);
      console.log(`   Current: $${currentPrice.toFixed(4)}`);
      console.log(`   TP Target: $${tpPrice.toFixed(4)}`);
      console.log(`   SL Target: $${slPrice.toFixed(4)}`);

      // Check if TP/SL would trigger immediately
      let canPlaceTP = false;
      let canPlaceSL = false;

      if (pos.side === "LONG") {
        // LONG: TP is above entry, SL is below entry
        // TP triggers when price goes UP to TP level
        // SL triggers when price goes DOWN to SL level
        canPlaceTP = currentPrice < tpPrice;
        canPlaceSL = currentPrice > slPrice;

        if (!canPlaceTP) {
          console.log(`   ⚠️  Cannot place TP: Current price ($${currentPrice.toFixed(4)}) >= TP ($${tpPrice.toFixed(4)})`);
        }
        if (!canPlaceSL) {
          console.log(`   ⚠️  Cannot place SL: Current price ($${currentPrice.toFixed(4)}) <= SL ($${slPrice.toFixed(4)})`);
        }
      } else {
        // SHORT: TP is below entry, SL is above entry
        // TP triggers when price goes DOWN to TP level
        // SL triggers when price goes UP to SL level
        canPlaceTP = currentPrice > tpPrice;
        canPlaceSL = currentPrice < slPrice;

        if (!canPlaceTP) {
          console.log(`   ⚠️  Cannot place TP: Current price ($${currentPrice.toFixed(4)}) <= TP ($${tpPrice.toFixed(4)})`);
        }
        if (!canPlaceSL) {
          console.log(`   ⚠️  Cannot place SL: Current price ($${currentPrice.toFixed(4)}) >= SL ($${slPrice.toFixed(4)})`);
        }
      }

      if (!canPlaceTP && !canPlaceSL) {
        console.log(`   ❌ Cannot place either TP or SL - price has moved too much`);
        console.log(`   💡 Suggestion: Close this position manually or adjust TP/SL prices`);
        continue;
      }

      // Get precision info
      const exchangeInfo = await client.getExchangeInfo();
      const symbolInfo = exchangeInfo.symbols.find((s) => s.symbol === pos.symbol);
      if (!symbolInfo) {
        console.error(`   ❌ Symbol not found`);
        continue;
      }

      const qtyPrecision = symbolInfo.quantityPrecision;
      const pricePrecision = symbolInfo.pricePrecision;
      const priceFilter = symbolInfo.filters.find((f) => f.filterType === "PRICE_FILTER");
      const tickSize = priceFilter?.tickSize ? parseFloat(priceFilter.tickSize) : null;

      const roundPrice = (price: number): number => {
        if (tickSize) {
          const rounded = Math.round(price / tickSize) * tickSize;
          return parseFloat(rounded.toFixed(pricePrecision));
        }
        return parseFloat(price.toFixed(pricePrecision));
      };

      const tpPriceRounded = roundPrice(tpPrice);
      const slPriceRounded = roundPrice(slPrice);
      const quantity = parseFloat(parseFloat(pos.currentSize).toFixed(qtyPrecision));
      const closeSide = pos.side === "LONG" ? "SELL" : "BUY";

      let tpOrderId: string | null = null;
      let slOrderId: string | null = null;

      // Place TP if possible
      if (canPlaceTP) {
        console.log(`\n   Placing TP order...`);
        const tpOrderParams: any = {
          symbol: pos.symbol,
          side: closeSide,
          type: "TAKE_PROFIT",
          quantity: quantity.toString(),
          price: tpPriceRounded.toString(),
          stopPrice: tpPriceRounded.toString(),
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

      // Place SL if possible
      if (canPlaceSL) {
        console.log(`\n   Placing SL order...`);
        const slOrderParams: any = {
          symbol: pos.symbol,
          side: closeSide,
          type: "STOP_MARKET",
          quantity: quantity.toString(),
          stopPrice: slPriceRounded.toString(),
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

      // Update position
      if (tpOrderId || slOrderId) {
        await db
          .update(positions)
          .set({
            takeProfitOrderId: tpOrderId,
            stopLossOrderId: slOrderId,
          })
          .where(eq(positions.id, pos.id));

        console.log(`   ✅ Position updated`);
      }
    } catch (error: any) {
      console.error(`   ❌ Error: ${error.message}`);
    }
  }

  console.log(`\n✅ Done`);
  process.exit(0);
}

placeTpSlSafe().catch((error) => {
  console.error("❌ Error:", error);
  process.exit(1);
});
