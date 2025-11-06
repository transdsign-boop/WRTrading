import { storage } from "./storage";

async function testApiResponse() {
  try {
    console.log("\n=== TESTING API RESPONSES ===\n");

    // Test what positions API returns
    const openPositions = await storage.getOpenPositions();
    console.log(`Open positions from DB: ${openPositions.length}`);

    if (openPositions.length > 0) {
      const firstPos = openPositions[0];
      console.log("\nFirst position:");
      console.log(`  ID: ${firstPos.id}`);
      console.log(`  Symbol: ${firstPos.symbol}`);
      console.log(`  Side: ${firstPos.side}`);
    }

    // Test what trades API returns
    const allTrades = await storage.getTrades(1000);
    console.log(`\nAll trades: ${allTrades.length}`);

    // Group by position ID
    const tradesByPosition = new Map<string, any[]>();
    for (const trade of allTrades) {
      if (trade.positionId) {
        if (!tradesByPosition.has(trade.positionId)) {
          tradesByPosition.set(trade.positionId, []);
        }
        tradesByPosition.get(trade.positionId)!.push(trade);
      }
    }

    console.log(`\nTrades grouped by position ID: ${tradesByPosition.size} positions\n`);

    // Show first few
    let count = 0;
    for (const [posId, trades] of tradesByPosition) {
      if (count++ >= 3) break;

      const position = openPositions.find(p => p.id === posId);
      console.log(`Position ${posId.substring(0, 8)}... (${position?.symbol || 'UNKNOWN'})`);
      console.log(`  Trades: ${trades.length}`);

      const dcaTrades = trades.filter(t => t.tradeType === 'DCA');
      console.log(`  DCA trades: ${dcaTrades.length}`);

      if (dcaTrades.length > 0) {
        console.log(`  Sample DCA: size=${dcaTrades[0].size}, price=${dcaTrades[0].price}`);
      }
      console.log();
    }

  } catch (error) {
    console.error("Error:", error);
  }
}

testApiResponse();
