import { db } from "./db";
import { positions, trades } from "@shared/schema";
import { eq, and, like, desc } from "drizzle-orm";

async function checkHypePosition() {
  // Find HYPE positions closed on Nov 23
  const results = await db
    .select()
    .from(positions)
    .where(
      and(
        like(positions.symbol, "%HYPE%"),
        eq(positions.status, "CLOSED")
      )
    )
    .orderBy(desc(positions.closedAt));

  console.log("HYPE positions closed on Nov 23:\n");

  for (const p of results) {
    const closedAt = p.closedAt ? new Date(p.closedAt) : null;
    if (closedAt && closedAt.toISOString().includes("2025-11-23")) {
      const hours = closedAt.getUTCHours();
      const minutes = closedAt.getUTCMinutes();

      // Check if around 9:01 AM (could be UTC or local)
      console.log(`Position ID: ${p.id}`);
      console.log(`Symbol: ${p.symbol}, Side: ${p.side}`);
      console.log(`Entry Price: ${p.entryPrice}`);
      console.log(`Current Price: ${p.currentPrice}`);
      console.log(`Size: ${p.currentSize}`);
      console.log(`Realized P&L: $${p.realizedPnl}`);
      console.log(`Close Reason: ${p.closeReason}`);
      console.log(`Closed At: ${closedAt.toISOString()} (UTC)`);

      // Get associated trades
      const positionTrades = await db
        .select()
        .from(trades)
        .where(eq(trades.positionId, p.id));

      console.log(`\nAssociated trades:`);
      for (const t of positionTrades) {
        console.log(`  - ${t.tradeType}: ${t.side} @ ${t.price} (size: ${t.size})`);
      }
      console.log("\n" + "=".repeat(50) + "\n");
    }
  }
}

checkHypePosition()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
