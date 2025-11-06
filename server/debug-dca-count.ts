import { storage } from "./storage";

async function debugDcaCount() {
  try {
    // Get open positions from database
    const openPositions = await storage.getOpenPositions();
    console.log("\n=== OPEN POSITIONS IN DATABASE ===");
    console.log(`Found ${openPositions.length} open positions\n`);

    for (const pos of openPositions) {
      console.log(`Position: ${pos.id}`);
      console.log(`  Symbol: ${pos.symbol}`);
      console.log(`  Side: ${pos.side}`);
      console.log(`  Entry: $${pos.entryPrice}`);
      console.log(`  Size: ${pos.currentSize}`);

      // Get trades for this position
      const trades = await storage.getTradesByPosition(pos.id);
      console.log(`  Trades: ${trades.length}`);

      for (const trade of trades) {
        console.log(`    - ${trade.tradeType}: ${trade.size} @ $${trade.price}`);
      }

      const dcaCount = trades.filter(t => t.tradeType === 'DCA').length;
      console.log(`  DCA Count: ${dcaCount}\n`);
    }

    // Get all trades
    console.log("=== ALL RECENT TRADES ===");
    const allTrades = await storage.getTrades(50);
    console.log(`Found ${allTrades.length} recent trades\n`);

    for (const trade of allTrades.slice(0, 10)) {
      console.log(`${trade.tradeType} - ${trade.symbol} ${trade.side}`);
      console.log(`  Position ID: ${trade.positionId || 'NULL'}`);
      console.log(`  Size: ${trade.size} @ $${trade.price}`);
      console.log(`  Executed: ${trade.executedAt}\n`);
    }

  } catch (error) {
    console.error("Error:", error);
  }
}

debugDcaCount();
