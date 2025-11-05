import { db } from "./db";
import { trades, positions } from "@shared/schema";
import { eq, and, inArray } from "drizzle-orm";

/**
 * Fix timestamps for backfilled closing trades
 */
async function fixTradeTimestamps() {
  console.log("🔄 Fixing timestamps for backfilled trades...");

  // Get all closed positions
  const closedPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "CLOSED"));

  console.log(`Found ${closedPositions.length} closed positions`);

  let fixedCount = 0;

  for (const position of closedPositions) {
    // Get closing trades for this position (created in last 15 minutes)
    const now = new Date();
    const fifteenMinutesAgo = new Date(now.getTime() - 15 * 60 * 1000);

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
      // Only update if the trade was created recently (likely from backfill)
      const tradeTime = new Date(trade.executedAt);
      if (tradeTime >= fifteenMinutesAgo) {
        // Use position's closedAt timestamp, or createdAt if closedAt is missing
        const correctTimestamp = position.closedAt || position.createdAt;

        await db
          .update(trades)
          .set({ executedAt: correctTimestamp })
          .where(eq(trades.id, trade.id));

        console.log(
          `✅ Fixed ${position.symbol}: ${tradeTime.toISOString()} → ${correctTimestamp.toISOString()}`
        );
        fixedCount++;
      }
    }
  }

  console.log(`\n✅ Fixed ${fixedCount} trade timestamps`);
  process.exit(0);
}

fixTradeTimestamps().catch((error) => {
  console.error("❌ Error fixing timestamps:", error);
  process.exit(1);
});
