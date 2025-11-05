import { db } from "./db";
import { positions, trades } from "@shared/schema";
import { eq, desc } from "drizzle-orm";

async function checkShortEntry() {
  const posId = "b0b416b3-fa52-43b8-a31f-13eb562b79df";

  const pos = await db.select().from(positions).where(eq(positions.id, posId)).limit(1);
  const posTrades = await db.select().from(trades).where(eq(trades.positionId, posId)).orderBy(desc(trades.executedAt));

  console.log("=== ASTERUSDT SHORT POSITION ===\n");
  console.log("Position entry price from DB:", pos[0].entryPrice);
  console.log("Position current size:", pos[0].currentSize);
  console.log("TP Price:", pos[0].takeProfitPrice);
  console.log("SL Price:", pos[0].stopLossPrice);

  console.log("\n=== ALL TRADES FOR THIS POSITION ===\n");
  for (const trade of posTrades) {
    console.log(`${trade.executedAt?.toISOString()} - ${trade.tradeType}`);
    console.log(`  Side: ${trade.side}, Price: $${trade.price}, Size: ${trade.size}`);
    if (trade.closeReason) {
      console.log(`  Close Reason: ${trade.closeReason}`);
    }
  }

  process.exit(0);
}

checkShortEntry().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
