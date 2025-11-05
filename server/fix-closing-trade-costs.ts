import { db } from "./db";
import { trades, positions } from "@shared/schema";
import { eq, and, inArray } from "drizzle-orm";

/**
 * Fix cost values for closing trades - should use position margin, not full notional
 */
async function fixClosingTradeCosts() {
  console.log("🔄 Fixing cost values for closing trades...");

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
      const currentCost = parseFloat(trade.costUsd);
      const correctCost = parseFloat(position.totalCostUsd);

      // Only update if the cost is significantly different (indicating it's using notional value)
      if (Math.abs(currentCost - correctCost) > 1) {
        await db
          .update(trades)
          .set({ costUsd: correctCost.toString() })
          .where(eq(trades.id, trade.id));

        console.log(
          `✅ Fixed ${position.symbol}: $${currentCost.toFixed(2)} → $${correctCost.toFixed(2)}`
        );
        fixedCount++;
      }
    }
  }

  console.log(`\n✅ Fixed ${fixedCount} closing trade costs`);
  process.exit(0);
}

fixClosingTradeCosts().catch((error) => {
  console.error("❌ Error fixing costs:", error);
  process.exit(1);
});
