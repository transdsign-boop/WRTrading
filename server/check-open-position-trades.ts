import { storage } from "./storage";

async function checkOpenPositionTrades() {
  try {
    const openPositions = await storage.getOpenPositions();
    const allTrades = await storage.getTrades(1000);

    console.log("\n=== CHECKING OPEN POSITIONS FOR TRADES ===\n");

    for (const pos of openPositions) {
      const trades = allTrades.filter(t => t.positionId === pos.id);
      const dcaTrades = trades.filter(t => t.tradeType === 'DCA');

      console.log(`${pos.symbol} ${pos.side} (ID: ${pos.id.substring(0, 8)}...)`);
      console.log(`  Total trades: ${trades.length}`);
      console.log(`  DCA trades: ${dcaTrades.length}`);

      if (trades.length > 0) {
        console.log(`  Trade types: ${trades.map(t => t.tradeType).join(', ')}`);
      } else {
        console.log(`  ⚠️  NO TRADES FOUND FOR THIS POSITION`);
      }
      console.log();
    }

    // Check if there are orphaned DCA trades
    console.log("\n=== CHECKING FOR ORPHANED DCA TRADES ===\n");
    const openPositionIds = new Set(openPositions.map(p => p.id));
    const dcaTrades = allTrades.filter(t => t.tradeType === 'DCA');

    console.log(`Total DCA trades in database: ${dcaTrades.length}`);

    const orphanedDcaTrades = dcaTrades.filter(t => t.positionId && !openPositionIds.has(t.positionId));
    console.log(`DCA trades linked to closed/missing positions: ${orphanedDcaTrades.length}`);

    const linkedDcaTrades = dcaTrades.filter(t => t.positionId && openPositionIds.has(t.positionId));
    console.log(`DCA trades linked to open positions: ${linkedDcaTrades.length}`);

  } catch (error) {
    console.error("Error:", error);
  }
}

checkOpenPositionTrades();
