import { db } from "./db";
import { positions, trades } from "@shared/schema";
import { eq, and, inArray, desc, gte, lte } from "drizzle-orm";

async function fixRecentPnl() {
  console.log("🔄 Fixing P&L for recent closed positions...\n");

  // Get last 20 closed positions (what shows in recent trades)
  const closedPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "CLOSED"))
    .orderBy(desc(positions.closedAt))
    .limit(20);

  console.log(`Found ${closedPositions.length} recent closed positions\n`);

  let updated = 0;

  for (const position of closedPositions) {
    // Find the closing trade for this position
    let closingTrades = await db
      .select()
      .from(trades)
      .where(
        and(
          eq(trades.positionId, position.id),
          inArray(trades.tradeType, ["TAKE_PROFIT", "STOP_LOSS", "MANUAL", "EMERGENCY", "HUMAN_TRADE"])
        )
      );

    // If no linked closing trade, try to find by matching criteria
    if (closingTrades.length === 0 && position.closedAt) {
      const closedTime = new Date(position.closedAt);
      const windowStart = new Date(closedTime.getTime() - 5000);
      const windowEnd = new Date(closedTime.getTime() + 5000);

      closingTrades = await db
        .select()
        .from(trades)
        .where(
          and(
            eq(trades.symbol, position.symbol),
            inArray(trades.tradeType, ["TAKE_PROFIT", "STOP_LOSS", "MANUAL", "EMERGENCY", "HUMAN_TRADE"]),
            gte(trades.executedAt, windowStart),
            lte(trades.executedAt, windowEnd)
          )
        );
    }

    if (closingTrades.length === 0) {
      console.log(`⚠️  ${position.symbol} (${position.side}): No closing trade found, skipping`);
      continue;
    }

    // Use the last closing trade
    const closingTrade = closingTrades[closingTrades.length - 1];
    const executionPrice = parseFloat(closingTrade.price);
    const entryPrice = parseFloat(position.entryPrice);
    const positionSize = parseFloat(position.currentSize);

    // Calculate correct P&L
    let correctPnl: number;
    if (position.side === "LONG") {
      correctPnl = (executionPrice - entryPrice) * positionSize;
    } else {
      correctPnl = (entryPrice - executionPrice) * positionSize;
    }

    const oldPnl = parseFloat(position.realizedPnl || "0");
    const difference = correctPnl - oldPnl;

    // Update if there's a significant difference
    if (Math.abs(difference) > 0.01) {
      await db
        .update(positions)
        .set({ realizedPnl: correctPnl.toFixed(2) })
        .where(eq(positions.id, position.id));

      console.log(
        `✅ ${position.symbol} (${position.side}): $${oldPnl.toFixed(2)} → $${correctPnl.toFixed(2)} (${difference >= 0 ? "+" : ""}${difference.toFixed(2)})`
      );
      updated++;
    } else {
      console.log(`✓ ${position.symbol} (${position.side}): $${oldPnl.toFixed(2)} (already correct)`);
    }
  }

  console.log(`\n📊 Updated: ${updated} positions`);
}

fixRecentPnl()
  .then(() => {
    console.log("\n✅ Done!");
    process.exit(0);
  })
  .catch((error) => {
    console.error("Error:", error);
    process.exit(1);
  });
