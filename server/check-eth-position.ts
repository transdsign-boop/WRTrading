import { db } from "./db";
import { positions, apiCredentials } from "@shared/schema";
import { eq, and } from "drizzle-orm";
import { AsterClient } from "./aster-client";

async function checkEthPosition() {
  console.log("=== CHECKING ETHUSDT POSITIONS ===\n");

  // Get credentials
  const credsList = await db.select().from(apiCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);

  // Check DB positions
  console.log("DATABASE POSITIONS:");
  const dbPositions = await db
    .select()
    .from(positions)
    .where(and(
      eq(positions.symbol, "ETHUSDT"),
      eq(positions.status, "OPEN")
    ));

  if (dbPositions.length === 0) {
    console.log("No open ETHUSDT positions in database\n");
  } else {
    for (const pos of dbPositions) {
      console.log(`  - ${pos.side}: Size=${pos.currentSize}, Entry=$${pos.entryPrice}`);
      console.log(`    TP Order: ${pos.takeProfitOrderId || "NONE"}`);
      console.log(`    SL Order: ${pos.stopLossOrderId || "NONE"}`);
    }
    console.log();
  }

  // Check exchange positions
  console.log("EXCHANGE POSITIONS:");
  const exchangePositions = await client.getPositions();
  const ethPositions = exchangePositions.filter(pos =>
    pos.symbol === "ETHUSDT" && parseFloat(pos.positionAmt) !== 0
  );

  if (ethPositions.length === 0) {
    console.log("No open ETHUSDT positions on exchange\n");
  } else {
    for (const pos of ethPositions) {
      const amt = parseFloat(pos.positionAmt);
      const side = amt > 0 ? "LONG" : "SHORT";
      console.log(`  - ${side} (${pos.positionSide || "BOTH"}): Amt=${pos.positionAmt}, Entry=$${pos.entryPrice}`);
    }
    console.log();
  }

  // Check orders
  console.log("EXCHANGE ORDERS:");
  const openOrders = await client.getOpenOrders("ETHUSDT");

  if (openOrders.length === 0) {
    console.log("No open ETHUSDT orders on exchange\n");
  } else {
    console.log(`Total: ${openOrders.length} orders\n`);
    for (const order of openOrders) {
      console.log(`  Order ${order.orderId}:`);
      console.log(`    Type: ${order.type}`);
      console.log(`    Side: ${order.side}`);
      console.log(`    Position Side: ${order.positionSide || "N/A"}`);
      console.log(`    Price: ${order.stopPrice || order.price}`);
      console.log();
    }
  }

  process.exit(0);
}

checkEthPosition().catch((error) => {
  console.error("❌ Error:", error);
  process.exit(1);
});
