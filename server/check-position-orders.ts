import { db } from "./db";
import { positions } from "@shared/schema";
import { eq } from "drizzle-orm";

async function checkPositionOrders() {
  console.log("=== CHECKING POSITION TP/SL ORDER IDs ===\n");

  // Get all open positions
  const openPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "OPEN"));

  for (const pos of openPositions) {
    console.log(`\n${pos.symbol} ${pos.side} (ID: ${pos.id})`);
    console.log(`  Entry Price: ${pos.entryPrice}`);
    console.log(`  Current Size: ${pos.currentSize}`);
    console.log(`  TP Price: ${pos.takeProfitPrice}`);
    console.log(`  SL Price: ${pos.stopLossPrice}`);
    console.log(`  TP Order ID: ${pos.takeProfitOrderId || "NOT SET"}`);
    console.log(`  SL Order ID: ${pos.stopLossOrderId || "NOT SET"}`);

    if (!pos.takeProfitOrderId && !pos.stopLossOrderId) {
      console.log(`  ⚠️  ORPHANED - No TP/SL orders!`);
    }
  }

  process.exit(0);
}

checkPositionOrders().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
