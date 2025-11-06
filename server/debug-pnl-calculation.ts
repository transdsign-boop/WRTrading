import { storage } from "./storage";
import { AsterClient } from "./aster-client";

async function debugPnlCalculation() {
  try {
    const credentials = await storage.getApiCredentials();
    if (credentials.length === 0) {
      console.log("No credentials");
      return;
    }

    const client = new AsterClient(credentials[0]);

    // Get account info from exchange
    const accountInfo = await client.getAccountInfo();
    const exchangePositions = await client.getPositions();

    console.log("\n=== EXCHANGE DATA ===");
    console.log(`Total Unrealized PnL (Exchange): $${parseFloat(accountInfo.totalUnrealizedProfit).toFixed(2)}`);
    console.log(`Total Wallet Balance: $${parseFloat(accountInfo.totalWalletBalance).toFixed(2)}`);
    console.log(`Total Margin Balance: $${parseFloat(accountInfo.totalMarginBalance).toFixed(2)}`);

    // Get open positions from exchange
    const activeExchangePositions = exchangePositions.filter(p => parseFloat(p.positionAmt) !== 0);
    console.log(`\nOpen Positions on Exchange: ${activeExchangePositions.length}`);

    let exchangeTotalPnl = 0;
    for (const pos of activeExchangePositions) {
      const pnl = parseFloat(pos.unRealizedProfit);
      exchangeTotalPnl += pnl;
      console.log(`  ${pos.symbol} ${parseFloat(pos.positionAmt) > 0 ? 'LONG' : 'SHORT'}: $${pnl.toFixed(2)}`);
    }
    console.log(`Exchange Total (sum of positions): $${exchangeTotalPnl.toFixed(2)}`);

    // Get positions from database
    console.log("\n=== DATABASE DATA ===");
    const dbPositions = await storage.getOpenPositions();
    console.log(`Open Positions in DB: ${dbPositions.length}`);

    let dbTotalPnl = 0;
    for (const pos of dbPositions) {
      const pnl = parseFloat(pos.unrealizedPnl || "0");
      dbTotalPnl += pnl;
      console.log(`  ${pos.symbol} ${pos.side}: $${pnl.toFixed(2)}`);
    }
    console.log(`Database Total: $${dbTotalPnl.toFixed(2)}`);

    // Check what the API returns
    console.log("\n=== API STATS ENDPOINT ===");
    const openPositions = await storage.getOpenPositions();

    let totalCapitalDeployed = 0;
    let totalUnrealizedPnl = 0;
    let winningPositions = 0;
    let losingPositions = 0;

    for (const position of openPositions) {
      const cost = parseFloat(position.totalCostUsd);
      const pnl = parseFloat(position.unrealizedPnl || "0");

      totalCapitalDeployed += cost;
      totalUnrealizedPnl += pnl;

      if (pnl > 0) {
        winningPositions++;
      } else if (pnl < 0) {
        losingPositions++;
      }
    }

    console.log(`Stats API would return: $${totalUnrealizedPnl.toFixed(2)}`);
    console.log(`Winning/Losing: ${winningPositions}/${losingPositions}`);

    // Compare
    console.log("\n=== COMPARISON ===");
    const difference = exchangeTotalPnl - dbTotalPnl;
    console.log(`Exchange Total:  $${exchangeTotalPnl.toFixed(2)}`);
    console.log(`Database Total:  $${dbTotalPnl.toFixed(2)}`);
    console.log(`Difference:      $${difference.toFixed(2)}`);

    if (Math.abs(difference) > 0.01) {
      console.log(`\n⚠️  MISMATCH DETECTED`);

      // Find which positions are missing or mismatched
      console.log("\n=== ANALYZING MISMATCH ===");

      for (const exPos of activeExchangePositions) {
        const side = parseFloat(exPos.positionAmt) > 0 ? 'LONG' : 'SHORT';
        const dbPos = dbPositions.find(p =>
          p.symbol === exPos.symbol && p.side === side
        );

        if (!dbPos) {
          console.log(`❌ Position on exchange but NOT in database:`);
          console.log(`   ${exPos.symbol} ${side} PnL: $${parseFloat(exPos.unRealizedProfit).toFixed(2)}`);
        } else {
          const exPnl = parseFloat(exPos.unRealizedProfit);
          const dbPnl = parseFloat(dbPos.unrealizedPnl || "0");
          if (Math.abs(exPnl - dbPnl) > 0.01) {
            console.log(`⚠️  PnL mismatch for ${exPos.symbol} ${side}:`);
            console.log(`   Exchange: $${exPnl.toFixed(2)}`);
            console.log(`   Database: $${dbPnl.toFixed(2)}`);
            console.log(`   Entry Price (DB): $${dbPos.entryPrice}`);
            console.log(`   Entry Price (Exchange): $${exPos.entryPrice}`);
            console.log(`   Size (DB): ${dbPos.currentSize}`);
            console.log(`   Size (Exchange): ${Math.abs(parseFloat(exPos.positionAmt))}`);
          }
        }
      }

      for (const dbPos of dbPositions) {
        const exPos = activeExchangePositions.find(p => {
          const side = parseFloat(p.positionAmt) > 0 ? 'LONG' : 'SHORT';
          return p.symbol === dbPos.symbol && side === dbPos.side;
        });

        if (!exPos) {
          console.log(`❌ Position in database but NOT on exchange:`);
          console.log(`   ${dbPos.symbol} ${dbPos.side} PnL: $${parseFloat(dbPos.unrealizedPnl || "0").toFixed(2)}`);
        }
      }
    } else {
      console.log(`✅ PnL totals match!`);
    }

  } catch (error) {
    console.error("Error:", error);
  }
}

debugPnlCalculation();
