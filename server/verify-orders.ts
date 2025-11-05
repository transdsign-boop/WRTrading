import { db } from "./db";
import { positions, apiCredentials } from "@shared/schema";
import { eq } from "drizzle-orm";
import { AsterClient } from "./aster-client";

async function verifyOrders() {
  console.log("=== VERIFYING ORDER CLEANUP ===\n");

  const credsList = await db.select().from(apiCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);

  const openPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "OPEN"));

  console.log(`Open Positions: ${openPositions.length}\n`);

  let totalOrders = 0;
  let totalTPOrders = 0;
  let totalSLOrders = 0;

  for (const position of openPositions) {
    try {
      const openOrders = await client.getOpenOrders(position.symbol);
      const tpSlOrders = openOrders.filter(
        order => order.type === "TAKE_PROFIT" || order.type === "STOP_MARKET" || order.type === "STOP"
      );

      console.log(`📍 ${position.symbol} ${position.side}:`);
      console.log(`   Open TP/SL orders: ${tpSlOrders.length}`);

      if (tpSlOrders.length > 0) {
        for (const order of tpSlOrders) {
          console.log(`     - ${order.type} (ID: ${order.orderId})`);
          if (order.type === "TAKE_PROFIT") totalTPOrders++;
          if (order.type === "STOP_MARKET" || order.type === "STOP") totalSLOrders++;
        }
      }

      totalOrders += tpSlOrders.length;

      if (tpSlOrders.length !== 2) {
        console.log(`   ⚠️  Expected 2 orders, found ${tpSlOrders.length}`);
      } else {
        console.log(`   ✅ Correct order count`);
      }

      console.log();
    } catch (error: any) {
      console.error(`   ❌ Error: ${error.message}\n`);
    }
  }

  console.log("=".repeat(60));
  console.log("SUMMARY:");
  console.log(`Total positions: ${openPositions.length}`);
  console.log(`Total TP/SL orders: ${totalOrders}`);
  console.log(`  - Take Profit orders: ${totalTPOrders}`);
  console.log(`  - Stop Loss orders: ${totalSLOrders}`);
  console.log(`Expected total: ${openPositions.length * 2}`);

  if (totalOrders === openPositions.length * 2) {
    console.log("\n✅ ORDER CLEANUP SUCCESSFUL - Exactly 2 orders per position!");
  } else {
    console.log(`\n⚠️  Found ${totalOrders} orders, expected ${openPositions.length * 2}`);
  }

  process.exit(0);
}

verifyOrders().catch((error) => {
  console.error("❌ Error:", error);
  process.exit(1);
});
