import { db } from "./db";
import { positions, apiCredentials } from "@shared/schema";
import { eq } from "drizzle-orm";
import { AsterClient } from "./aster-client";

async function checkExchangeOrders() {
  console.log("=== CHECKING ACTUAL EXCHANGE ORDERS ===\n");

  // Get credentials
  const credsList = await db.select().from(apiCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);

  // Get ASTER positions
  const asterPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "OPEN"));

  const asterOnly = asterPositions.filter(p => p.symbol === "ASTERUSDT");

  for (const pos of asterOnly) {
    console.log(`\n📍 ${pos.symbol} ${pos.side}`);
    console.log(`   DB TP Order ID: ${pos.takeProfitOrderId || "NOT SET"}`);
    console.log(`   DB SL Order ID: ${pos.stopLossOrderId || "NOT SET"}`);

    try {
      // Get all open orders for this symbol from exchange
      const openOrders = await client.getOpenOrders(pos.symbol);

      console.log(`\n   Open orders on exchange: ${openOrders.length}`);

      if (openOrders.length > 0) {
        for (const order of openOrders) {
          console.log(`   - Order ID: ${order.orderId}`);
          console.log(`     Type: ${order.type}`);
          console.log(`     Side: ${order.side}`);
          console.log(`     Price: ${order.price || order.stopPrice}`);
          console.log(`     Position Side: ${order.positionSide || "N/A"}`);
        }
      } else {
        console.log(`   ⚠️  NO ORDERS on exchange!`);
      }

      // Check if DB order IDs match exchange
      if (pos.takeProfitOrderId) {
        const tpExists = openOrders.find(o => o.orderId.toString() === pos.takeProfitOrderId);
        if (!tpExists) {
          console.log(`   ❌ TP Order ID ${pos.takeProfitOrderId} NOT FOUND on exchange`);
        } else {
          console.log(`   ✅ TP Order ID ${pos.takeProfitOrderId} CONFIRMED on exchange`);
        }
      }

      if (pos.stopLossOrderId) {
        const slExists = openOrders.find(o => o.orderId.toString() === pos.stopLossOrderId);
        if (!slExists) {
          console.log(`   ❌ SL Order ID ${pos.stopLossOrderId} NOT FOUND on exchange`);
        } else {
          console.log(`   ✅ SL Order ID ${pos.stopLossOrderId} CONFIRMED on exchange`);
        }
      }

    } catch (error: any) {
      console.error(`   ❌ Error: ${error.message}`);
    }
  }

  process.exit(0);
}

checkExchangeOrders().catch((error) => {
  console.error("❌ Error:", error);
  process.exit(1);
});
