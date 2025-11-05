import { db } from "./db";
import { trades } from "@shared/schema";
import { or, eq } from "drizzle-orm";

/**
 * Delete invalid trades that have zero size or price
 * These are placeholder/test trades that shouldn't exist
 */
async function deleteInvalidTrades() {
  console.log("🔄 Deleting invalid trades with zero size or price...");

  // Get all trades with zero size or price
  const allTrades = await db.select().from(trades);

  const invalidTrades = allTrades.filter(
    (t) => parseFloat(t.size) === 0 || parseFloat(t.price) === 0
  );

  console.log(`Found ${invalidTrades.length} invalid trades`);

  if (invalidTrades.length === 0) {
    console.log("✅ No invalid trades to delete");
    process.exit(0);
  }

  // Show what will be deleted
  console.log("\nInvalid trades to delete:");
  invalidTrades.forEach((t) => {
    console.log(
      `  - ${t.symbol} ${t.tradeType} | size: ${t.size} | price: ${t.price} | positionId: ${t.positionId || "null"}`
    );
  });

  // Delete them
  let deletedCount = 0;
  for (const trade of invalidTrades) {
    await db.delete(trades).where(eq(trades.id, trade.id));
    deletedCount++;
  }

  console.log(`\n✅ Deleted ${deletedCount} invalid trades`);
  process.exit(0);
}

deleteInvalidTrades().catch((error) => {
  console.error("❌ Error deleting invalid trades:", error);
  process.exit(1);
});
