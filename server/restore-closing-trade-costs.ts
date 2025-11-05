import { db } from "./db";
import { trades, positions } from "@shared/schema";
import { eq, and, inArray } from "drizzle-orm";

/**
 * Restore cost values for closing trades to notional values
 */
async function restoreClosingTradeCosts() {
  console.log("🔄 Restoring cost values for closing trades to notional values...");

  // Get all closed positions
  const closedPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "CLOSED"));

  console.log(`Found ${closedPositions.length} closed positions`);

  let fixedCount = 0;

  for (const position of closedPositions) {
    // Get closing trades for this position
    const closingTrades = await db
      .select()
      .from(trades)
      .where(
        and(
          eq(trades.positionId, position.id),
          inArray(trades.tradeType, ["TAKE_PROFIT", "STOP_LOSS", "MANUAL", "EMERGENCY"])
        )
      );

    for (const trade of closingTrades) {
      // Calculate notional value: size * price
      const size = parseFloat(trade.size);
      const price = parseFloat(trade.price);
      const notionalValue = size * price;
      const currentCost = parseFloat(trade.costUsd);

      // Only update if significantly different
      if (Math.abs(currentCost - notionalValue) > 1) {
        await db
          .update(trades)
          .set({ costUsd: notionalValue.toString() })
          .where(eq(trades.id, trade.id));

        console.log(
          `✅ Restored ${position.symbol}: $${currentCost.toFixed(2)} → $${notionalValue.toFixed(2)}`
        );
        fixedCount++;
      }
    }
  }

  console.log(`\n✅ Restored ${fixedCount} closing trade costs to notional values`);
  process.exit(0);
}

restoreClosingTradeCosts().catch((error) => {
  console.error("❌ Error restoring costs:", error);
  process.exit(1);
});
