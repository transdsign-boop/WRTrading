import { db } from "./db";
import { positions } from "@shared/schema";
import { eq } from "drizzle-orm";
import { AsterClient } from "./aster-client";
import { storage } from "./storage";

/**
 * Fix orphaned positions by placing TP/SL orders
 */
async function fixOrphanedTpSl() {
  console.log("🔄 Fixing orphaned positions...\n");

  // Get all open positions
  const openPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "OPEN"));

  // Find orphaned positions (no TP/SL order IDs)
  const orphaned = openPositions.filter(
    (p) => !p.takeProfitOrderId && !p.stopLossOrderId
  );

  if (orphaned.length === 0) {
    console.log("✅ No orphaned positions found");
    process.exit(0);
  }

  console.log(`Found ${orphaned.length} orphaned position(s):\n`);

  // Get credentials
  const credentials = await storage.getExchangeCredentials();
  if (!credentials || credentials.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credentials[0]);

  // Get trading config to check hedge mode
  const tradingConfig = await storage.getTradingConfig();
  const hedgeModeEnabled = tradingConfig?.hedgeModeEnabled ?? false;

  for (const pos of orphaned) {
    console.log(`\n📍 ${pos.symbol} ${pos.side}`);
    console.log(`   Entry: $${pos.entryPrice}`);
    console.log(`   TP: $${pos.takeProfitPrice}`);
    console.log(`   SL: $${pos.stopLossPrice}`);
    console.log(`   Size: ${pos.currentSize}`);

    try {
      // Get symbol precision
      const exchangeInfo = await client.getExchangeInfo();
      const symbolInfo = exchangeInfo.symbols.find((s) => s.symbol === pos.symbol);
      if (!symbolInfo) {
        console.error(`   ❌ Symbol ${pos.symbol} not found in exchange info`);
        continue;
      }

      const qtyPrecision = symbolInfo.quantityPrecision;
      const pricePrecision = symbolInfo.pricePrecision;

      // Get tick size for price rounding
      const priceFilter = symbolInfo.filters.find((f) => f.filterType === "PRICE_FILTER");
      const tickSize = priceFilter?.tickSize ? parseFloat(priceFilter.tickSize) : null;

      // Round prices to tick size
      const roundPrice = (price: number): number => {
        if (tickSize) {
          const rounded = Math.round(price / tickSize) * tickSize;
          return parseFloat(rounded.toFixed(pricePrecision));
        }
        return parseFloat(price.toFixed(pricePrecision));
      };

      const tpPrice = roundPrice(parseFloat(pos.takeProfitPrice));
      const slPrice = roundPrice(parseFloat(pos.stopLossPrice));
      const quantity = parseFloat(parseFloat(pos.currentSize).toFixed(qtyPrecision));

      // Determine close side (opposite of position)
      const closeSide = pos.side === "LONG" ? "SELL" : "BUY";

      console.log(`\n   Placing TP/SL orders...`);
      console.log(`   TP: ${tpPrice} | SL: ${slPrice} | Qty: ${quantity}`);

      // Place Take Profit order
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

      let tpOrderId: string | null = null;
      try {
        const tpOrder = await client.placeOrder(tpOrderParams);
        tpOrderId = tpOrder.orderId.toString();
        console.log(`   ✅ TP order placed: ${tpOrderId}`);
      } catch (error: any) {
        console.error(`   ⚠️  TP order failed: ${error.message}`);
        // Continue to try SL order
      }

      // Place Stop Loss order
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

      let slOrderId: string | null = null;
      try {
        const slOrder = await client.placeOrder(slOrderParams);
        slOrderId = slOrder.orderId.toString();
        console.log(`   ✅ SL order placed: ${slOrderId}`);
      } catch (error: any) {
        console.error(`   ⚠️  SL order failed: ${error.message}`);
      }

      // Update position with order IDs (even if only one succeeded)
      if (tpOrderId || slOrderId) {
        await db
          .update(positions)
          .set({
            takeProfitOrderId: tpOrderId,
            stopLossOrderId: slOrderId,
          })
          .where(eq(positions.id, pos.id));

        console.log(`   ✅ Position updated in database`);
      } else {
        console.error(`   ❌ Both TP and SL orders failed`);
      }
    } catch (error: any) {
      console.error(`   ❌ Error: ${error.message}`);
    }
  }

  console.log(`\n✅ Done fixing orphaned positions`);
  process.exit(0);
}

fixOrphanedTpSl().catch((error) => {
  console.error("❌ Error:", error);
  process.exit(1);
});
