import { db } from "./db";
import { trades, positions } from "@shared/schema";
import { eq, and, inArray } from "drizzle-orm";

/**
 * Fix historical trades that were labeled MANUAL but should be TAKE_PROFIT or STOP_LOSS
 */
async function fixTradeLabels() {
  console.log("🔄 Fixing historical trade labels...");

  // Get all MANUAL closing trades
  const manualTrades = await db
    .select()
    .from(trades)
    .where(eq(trades.tradeType, "MANUAL"));

  console.log(`Found ${manualTrades.length} MANUAL trades`);

  let fixedCount = 0;

  for (const trade of manualTrades) {
    if (!trade.positionId) {
      continue;
    }

    // Get the position this trade belongs to
    const position = await db
      .select()
      .from(positions)
      .where(eq(positions.id, trade.positionId))
      .limit(1);

    if (position.length === 0) {
      continue;
    }

    const pos = position[0];
    const closePrice = parseFloat(trade.price);
    const takeProfitPrice = parseFloat(pos.takeProfitPrice);
    const stopLossPrice = parseFloat(pos.stopLossPrice);

    // Calculate percentage difference from TP and SL
    const tpDiff = Math.abs((closePrice - takeProfitPrice) / takeProfitPrice) * 100;
    const slDiff = Math.abs((closePrice - stopLossPrice) / stopLossPrice) * 100;

    // Determine correct label (0.5% tolerance)
    let correctLabel: "TAKE_PROFIT" | "STOP_LOSS" | null = null;
    if (tpDiff < 0.5) {
      correctLabel = "TAKE_PROFIT";
    } else if (slDiff < 0.5) {
      correctLabel = "STOP_LOSS";
    }

    if (correctLabel) {
      await db
        .update(trades)
        .set({ tradeType: correctLabel })
        .where(eq(trades.id, trade.id));

      // Also update position closeReason
      await db
        .update(positions)
        .set({ closeReason: correctLabel })
        .where(eq(positions.id, pos.id));

      console.log(
        `✅ Fixed ${pos.symbol}: MANUAL → ${correctLabel} (close: $${closePrice.toFixed(2)}, ${correctLabel === "TAKE_PROFIT" ? "TP" : "SL"}: $${(correctLabel === "TAKE_PROFIT" ? takeProfitPrice : stopLossPrice).toFixed(2)})`
      );
      fixedCount++;
    }
  }

  console.log(`\n✅ Fixed ${fixedCount} trade labels`);
  process.exit(0);
}

fixTradeLabels().catch((error) => {
  console.error("❌ Error fixing trade labels:", error);
  process.exit(1);
});
