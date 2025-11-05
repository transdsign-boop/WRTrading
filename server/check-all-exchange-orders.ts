import { db } from "./db";
import { apiCredentials } from "@shared/schema";
import { AsterClient } from "./aster-client";

async function checkAllExchangeOrders() {
  console.log("=== CHECKING ALL OPEN ORDERS ON EXCHANGE ===\n");

  // Get credentials
  const credsList = await db.select().from(apiCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);

  // Get all positions from exchange
  const positions = await client.getPositions();

  // Filter to only positions with actual amounts
  const activePositions = positions.filter(pos => parseFloat(pos.positionAmt) !== 0);

  console.log(`Found ${activePositions.length} active position(s) on exchange\n`);

  let totalOrders = 0;
  let totalTPOrders = 0;
  let totalSLOrders = 0;
  let totalOtherOrders = 0;

  const ordersBySymbol: Record<string, any[]> = {};

  // Get all open orders for each symbol with an active position
  for (const pos of activePositions) {
    try {
      const openOrders = await client.getOpenOrders(pos.symbol);

      if (openOrders.length > 0) {
        ordersBySymbol[pos.symbol] = openOrders;
        totalOrders += openOrders.length;

        for (const order of openOrders) {
          if (order.type === "TAKE_PROFIT") {
            totalTPOrders++;
          } else if (order.type === "STOP_MARKET" || order.type === "STOP") {
            totalSLOrders++;
          } else {
            totalOtherOrders++;
          }
        }
      }
    } catch (error: any) {
      console.error(`   ❌ Error fetching orders for ${pos.symbol}: ${error.message}`);
    }
  }

  // Display orders by symbol
  for (const [symbol, orders] of Object.entries(ordersBySymbol)) {
    const position = activePositions.find(p => p.symbol === symbol);
    const positionSide = position ? (parseFloat(position.positionAmt) > 0 ? "LONG" : "SHORT") : "UNKNOWN";

    console.log(`📍 ${symbol} ${positionSide}:`);
    console.log(`   Total orders: ${orders.length}`);

    for (const order of orders) {
      console.log(`     - Order ${order.orderId}: ${order.type} ${order.side} @ ${order.stopPrice || order.price}`);
    }
    console.log();
  }

  console.log("=".repeat(60));
  console.log("SUMMARY:");
  console.log(`Total active positions: ${activePositions.length}`);
  console.log(`Total open orders: ${totalOrders}`);
  console.log(`  - Take Profit orders: ${totalTPOrders}`);
  console.log(`  - Stop Loss orders: ${totalSLOrders}`);
  console.log(`  - Other orders: ${totalOtherOrders}`);
  console.log(`\nExpected (2 per position): ${activePositions.length * 2}`);

  if (totalOrders === activePositions.length * 2 && totalOtherOrders === 0) {
    console.log("\n✅ PERFECT - Exactly 2 orders (1 TP + 1 SL) per position!");
  } else if (totalOrders > activePositions.length * 2) {
    console.log(`\n⚠️  DUPLICATES DETECTED - Found ${totalOrders - (activePositions.length * 2)} extra orders`);
  } else {
    console.log(`\n⚠️  MISSING ORDERS - Expected ${activePositions.length * 2}, found ${totalOrders}`);
  }

  process.exit(0);
}

checkAllExchangeOrders().catch((error) => {
  console.error("❌ Error:", error);
  process.exit(1);
});
