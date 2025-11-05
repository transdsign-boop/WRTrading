import { db } from "./db";
import { trades } from "@shared/schema";
import { desc } from "drizzle-orm";

async function checkRecentTrades() {
  console.log("=== RECENT TRADES ===\n");

  const recentTrades = await db
    .select()
    .from(trades)
    .orderBy(desc(trades.executedAt))
    .limit(10);

  for (const trade of recentTrades) {
    console.log(`\n${trade.executedAt?.toISOString()}`);
    console.log(`  ${trade.symbol} ${trade.side} ${trade.tradeType}`);
    console.log(`  Price: $${trade.price}`);
    console.log(`  Size: ${trade.size}`);
    console.log(`  Position ID: ${trade.positionId}`);
    if (trade.closeReason) {
      console.log(`  Close Reason: ${trade.closeReason}`);
    }
  }

  process.exit(0);
}

checkRecentTrades().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
