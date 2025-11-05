import { db } from "./db";
import { apiCredentials } from "@shared/schema";
import { AsterClient } from "./aster-client";

async function showAllPositionsAndOrders() {
  console.log("=== COMPLETE EXCHANGE SNAPSHOT ===\n");

  const credsList = await db.select().from(apiCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);

  // Get all positions from exchange
  const allPositions = await client.getPositions();
  const activePositions = allPositions.filter(pos => parseFloat(pos.positionAmt) !== 0);

  console.log(`ACTIVE POSITIONS ON EXCHANGE: ${activePositions.length}\n`);

  let totalOrders = 0;

  for (const pos of activePositions) {
    const amt = parseFloat(pos.positionAmt);
    const side = amt > 0 ? "LONG" : "SHORT";

    console.log(`📍 ${pos.symbol} ${side} (${pos.positionSide || "BOTH"}):`);
    console.log(`   Amount: ${pos.positionAmt}`);
    console.log(`   Entry Price: $${pos.entryPrice}`);
    console.log(`   Mark Price: $${pos.markPrice}`);
    console.log(`   Unrealized PnL: $${pos.unRealizedProfit}`);

    try {
      const openOrders = await client.getOpenOrders(pos.symbol);

      // Filter to only orders for THIS position side
      const positionOrders = openOrders.filter(order => {
        // In hedge mode, match position side
        if (order.positionSide && order.positionSide !== "BOTH") {
          return order.positionSide === pos.positionSide;
        }
        // In one-way mode, match by order side
        const orderIsClosing = (side === "LONG" && order.side === "SELL") || (side === "SHORT" && order.side === "BUY");
        return orderIsClosing;
      });

      console.log(`   Orders for this position: ${positionOrders.length}`);
      for (const order of positionOrders) {
        console.log(`     - ${order.type} ${order.side} (ID: ${order.orderId}) @ ${order.stopPrice || order.price}`);
      }

      totalOrders += positionOrders.length;
    } catch (error: any) {
      console.error(`   ❌ Error fetching orders: ${error.message}`);
    }

    console.log();
  }

  console.log("=".repeat(60));
  console.log(`Total positions: ${activePositions.length}`);
  console.log(`Total orders: ${totalOrders}`);
  console.log(`Expected: ${activePositions.length * 2}`);

  if (totalOrders === activePositions.length * 2) {
    console.log("\n✅ PERFECT - Exactly 2 orders per position!");
  } else {
    console.log(`\n⚠️  MISMATCH - ${totalOrders > activePositions.length * 2 ? 'Extra' : 'Missing'} orders detected`);
  }

  process.exit(0);
}

showAllPositionsAndOrders().catch((error) => {
  console.error("❌ Error:", error);
  process.exit(1);
});
