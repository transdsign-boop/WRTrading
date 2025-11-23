import { db } from "./db";
import { positions, trades } from "@shared/schema";
import { eq, and, inArray, like, gte, lte } from "drizzle-orm";

async function recalculateHistoricalPnl() {
  console.log("🔄 Recalculating historical P&L for closed positions...\n");

  // Get all closed positions
  const closedPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "CLOSED"));

  console.log(`Found ${closedPositions.length} closed positions\n`);

  let updated = 0;
  let skipped = 0;

  for (const position of closedPositions) {
    // Find the closing trade for this position (linked or by matching time/symbol/size)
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
      const windowStart = new Date(closedTime.getTime() - 5000); // 5 sec before
      const windowEnd = new Date(closedTime.getTime() + 5000); // 5 sec after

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
      skipped++;
      continue;
    }

    // Find entry trades - first check linked, then by time window
    let entryTrades = await db
      .select()
      .from(trades)
      .where(
        and(
          eq(trades.positionId, position.id),
          inArray(trades.tradeType, ["ENTRY", "DCA"])
        )
      );

    // If no linked entry trades, find by matching criteria around creation time
    if (entryTrades.length === 0 && position.createdAt) {
      const createdTime = new Date(position.createdAt);
      const windowStart = new Date(createdTime.getTime() - 5000);
      const windowEnd = new Date(createdTime.getTime() + 5000);

      entryTrades = await db
        .select()
        .from(trades)
        .where(
          and(
            eq(trades.symbol, position.symbol),
            inArray(trades.tradeType, ["ENTRY", "DCA"]),
            gte(trades.executedAt, windowStart),
            lte(trades.executedAt, windowEnd)
          )
        );
    }

    // Use the last closing trade
    const closingTrade = closingTrades[closingTrades.length - 1];
    const executionPrice = parseFloat(closingTrade.price);

    // Calculate actual entry price from entry trades if available
    let entryPrice: number;
    let positionSize: number;

    if (entryTrades.length > 0) {
      // Calculate weighted average entry price from all entry trades
      let totalCost = 0;
      let totalSize = 0;
      for (const et of entryTrades) {
        const price = parseFloat(et.price);
        const size = parseFloat(et.size);
        totalCost += price * size;
        totalSize += size;
      }
      entryPrice = totalCost / totalSize;
      positionSize = totalSize;
    } else {
      entryPrice = parseFloat(position.entryPrice);
      positionSize = parseFloat(position.currentSize);
    }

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
      skipped++;
    }
  }

  console.log(`\n📊 Summary:`);
  console.log(`   Updated: ${updated}`);
  console.log(`   Skipped: ${skipped}`);
  console.log(`   Total:   ${closedPositions.length}`);
}

recalculateHistoricalPnl()
  .then(() => {
    console.log("\n✅ Done!");
    process.exit(0);
  })
  .catch((error) => {
    console.error("Error:", error);
    process.exit(1);
  });
