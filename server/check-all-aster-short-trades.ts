import { db } from "./db";
import { trades } from "@shared/schema";
import { and, eq, desc, like } from "drizzle-orm";

async function checkAllAsterShortTrades() {
  console.log("=== ALL ASTERUSDT SHORT TRADES ===\n");

  const asterShortTrades = await db
    .select()
    .from(trades)
    .where(
      and(
        eq(trades.symbol, "ASTERUSDT"),
        eq(trades.side, "SELL")
      )
    )
    .orderBy(desc(trades.executedAt))
    .limit(20);

  for (const trade of asterShortTrades) {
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

checkAllAsterShortTrades().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
