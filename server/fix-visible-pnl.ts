import { db } from "./db";
import { positions, trades } from "@shared/schema";
import { eq, desc } from "drizzle-orm";

async function fixVisiblePnl() {
  // Get last 50 closed positions (covers what's visible)
  const closedPositions = await db.select().from(positions)
    .where(eq(positions.status, "CLOSED"))
    .orderBy(desc(positions.closedAt))
    .limit(50);

  console.log("Checking", closedPositions.length, "recent positions...\n");

  let fixed = 0;

  for (const pos of closedPositions) {
    // Get all trades for this position
    const posTrades = await db.select().from(trades)
      .where(eq(trades.positionId, pos.id));

    if (posTrades.length === 0) continue;

    // Calculate total entry size and weighted avg entry price
    let totalEntryCost = 0;
    let totalEntrySize = 0;
    let exitPrice = 0;
    let hasExit = false;

    for (const t of posTrades) {
      if (t.tradeType === "ENTRY" || t.tradeType === "DCA") {
        const size = parseFloat(t.size);
        const price = parseFloat(t.price);
        totalEntrySize += size;
        totalEntryCost += size * price;
      } else if (["TAKE_PROFIT", "STOP_LOSS", "MANUAL", "EMERGENCY", "HUMAN_TRADE"].includes(t.tradeType)) {
        exitPrice = parseFloat(t.price);
        hasExit = true;
      }
    }

    if (!hasExit || totalEntrySize === 0) continue;

    const avgEntryPrice = totalEntryCost / totalEntrySize;

    // Calculate correct PnL
    let correctPnl: number;
    if (pos.side === "LONG") {
      correctPnl = (exitPrice - avgEntryPrice) * totalEntrySize;
    } else {
      correctPnl = (avgEntryPrice - exitPrice) * totalEntrySize;
    }

    const currentPnl = parseFloat(pos.realizedPnl || "0");
    const currentSize = parseFloat(pos.currentSize || "0");

    // Check if size or PnL is significantly different
    const pnlDiff = Math.abs(correctPnl - currentPnl);
    const sizeDiff = Math.abs(totalEntrySize - currentSize);

    if (pnlDiff > 0.50 || sizeDiff > 0.01) {
      const closedAt = pos.closedAt ? new Date(pos.closedAt).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";

      console.log("---");
      console.log(pos.symbol, pos.side, "|", closedAt);
      console.log("  Size:", currentSize.toFixed(4), "->", totalEntrySize.toFixed(4));
      console.log("  PnL: $" + currentPnl.toFixed(2), "-> $" + correctPnl.toFixed(2));

      // Update the position
      await db.update(positions)
        .set({
          realizedPnl: correctPnl.toFixed(2),
          currentSize: totalEntrySize.toString()
        })
        .where(eq(positions.id, pos.id));

      fixed++;
    }
  }

  console.log("\n✅ Fixed", fixed, "positions");
}

fixVisiblePnl()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Error:", error);
    process.exit(1);
  });
