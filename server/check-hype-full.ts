import { db } from "./db";
import { positions, trades } from "@shared/schema";
import { eq } from "drizzle-orm";

async function checkHypeFull() {
  const positionId = "cd7e22c3-4932-4d58-a09c-0b8ba70e824c";

  // Get position
  const [position] = await db
    .select()
    .from(positions)
    .where(eq(positions.id, positionId));

  console.log("Position stored entry price:", position.entryPrice);
  console.log("Position side:", position.side);
  console.log("Position TP price setting:", position.takeProfitPrice);
  console.log("");

  // Get ALL trades for this position
  const allTrades = await db
    .select()
    .from(trades)
    .where(eq(trades.positionId, positionId));

  console.log("All trades for this position:\n");

  let totalEntryCost = 0;
  let totalEntrySize = 0;

  for (const t of allTrades) {
    console.log(`${t.tradeType} (${t.side}):`);
    console.log(`  Price: ${t.price}`);
    console.log(`  Size: ${t.size}`);
    console.log(`  Cost USD: ${t.costUsd}`);
    console.log(`  Executed: ${t.executedAt}`);
    console.log("");

    // Calculate actual average entry
    if (t.tradeType === "ENTRY" || t.tradeType === "DCA") {
      totalEntryCost += parseFloat(t.costUsd);
      totalEntrySize += parseFloat(t.size);
    }
  }

  if (totalEntrySize > 0) {
    const actualAvgEntry = totalEntryCost / totalEntrySize;
    console.log("=".repeat(50));
    console.log(`Calculated actual avg entry: $${actualAvgEntry.toFixed(8)}`);
    console.log(`Stored entry price: $${position.entryPrice}`);
    console.log(`Total entry cost: $${totalEntryCost.toFixed(2)}`);
    console.log(`Total size: ${totalEntrySize}`);

    // Find TP trade
    const tpTrade = allTrades.find(t => t.tradeType === "TAKE_PROFIT");
    if (tpTrade) {
      const tpPrice = parseFloat(tpTrade.price);
      const correctPnl = (tpPrice - actualAvgEntry) * totalEntrySize;
      console.log(`\nTP execution price: $${tpPrice}`);
      console.log(`Correct P&L should be: $${correctPnl.toFixed(2)}`);
      console.log(`Currently showing: $${position.realizedPnl}`);
    }
  }
}

checkHypeFull()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
