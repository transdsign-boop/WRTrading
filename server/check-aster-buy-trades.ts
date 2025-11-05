import { db } from "./db";
import { trades } from "@shared/schema";
import { and, eq, desc } from "drizzle-orm";

async function checkAsterBuyTrades() {
  console.log("=== ALL ASTERUSDT BUY TRADES (close SHORTs) ===\n");

  const asterBuyTrades = await db
    .select()
    .from(trades)
    .where(
      and(
        eq(trades.symbol, "ASTERUSDT"),
        eq(trades.side, "BUY")
      )
    )
    .orderBy(desc(trades.executedAt))
    .limit(20);

  for (const trade of asterBuyTrades) {
    console.log(`\n${trade.executedAt?.toISOString()}`);
    console.log(`  Type: ${trade.tradeType}`);
    console.log(`  Side: ${trade.side}`);
    console.log(`  Price: $${trade.price}`);
    console.log(`  Size: ${trade.size}`);
    console.log(`  Position ID: ${trade.positionId}`);
    if (trade.closeReason) {
      console.log(`  Close Reason: ${trade.closeReason}`);
    }
  }

  process.exit(0);
}

checkAsterBuyTrades().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
