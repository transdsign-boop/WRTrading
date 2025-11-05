import { db } from "./db";
import { trades, positions } from "@shared/schema";
import { desc, eq } from "drizzle-orm";

async function checkTrades() {
  console.log("=== CHECKING TRADES AND POSITIONS ===\n");

  // Get all positions
  const allPositions = await db
    .select()
    .from(positions)
    .orderBy(desc(positions.createdAt));

  console.log("POSITIONS:");
  allPositions.forEach((p) => {
    console.log(`${p.symbol} | ${p.status} | id: ${p.id}`);
    console.log(`  side: ${p.side} | entry: ${p.entryPrice} | size: ${p.currentSize}`);
    if (p.status === "CLOSED") {
      console.log(`  closeReason: ${p.closeReason}`);
    }
    console.log("");
  });

  // Get all trades
  const allTrades = await db
    .select()
    .from(trades)
    .orderBy(desc(trades.executedAt));

  console.log("\n=== TRADES BY SYMBOL ===\n");

  // Group by symbol
  const bySymbol: Record<string, any[]> = {};
  for (const t of allTrades) {
    if (!bySymbol[t.symbol]) bySymbol[t.symbol] = [];
    bySymbol[t.symbol].push(t);
  }

  for (const [symbol, symbolTrades] of Object.entries(bySymbol)) {
    console.log(`${symbol}: ${symbolTrades.length} trades`);
    symbolTrades.forEach((t) => {
      console.log(
        `  - ${t.tradeType} | posId: ${t.positionId || "null"} | ${t.side} | size: ${t.size} | price: ${t.price} | executed: ${new Date(t.executedAt).toLocaleString()}`
      );
    });
    console.log("");
  }

  // Check ENTRY and DCA trades specifically
  console.log("\n=== ENTRY AND DCA TRADES ONLY ===\n");
  const entryDcaTrades = allTrades.filter(
    (t) => t.tradeType === "ENTRY" || t.tradeType === "DCA"
  );

  const bySymbol2: Record<string, any[]> = {};
  for (const t of entryDcaTrades) {
    if (!bySymbol2[t.symbol]) bySymbol2[t.symbol] = [];
    bySymbol2[t.symbol].push(t);
  }

  for (const [symbol, symbolTrades] of Object.entries(bySymbol2)) {
    console.log(`${symbol}: ${symbolTrades.length} ENTRY/DCA trades`);
    symbolTrades.forEach((t) => {
      const pos = allPositions.find((p) => p.id === t.positionId);
      const posStatus = pos ? pos.status : "no position";
      console.log(
        `  - ${t.tradeType} | posId: ${t.positionId || "null"} (${posStatus}) | size: ${t.size} | price: ${t.price}`
      );
    });
    console.log("");
  }

  process.exit(0);
}

checkTrades().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
