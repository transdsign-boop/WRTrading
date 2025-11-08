import { db } from "./db";
import { apiCredentials } from "@shared/schema";
import { AsterClient } from "./aster-client";
import { eq, or } from "drizzle-orm";

async function checkExchangePositions() {
  console.log("🔍 CHECKING EXCHANGE POSITIONS\n");

  // Get MPI TRST credential
  const credentials = await db
    .select()
    .from(apiCredentials)
    .where(or(eq(apiCredentials.name, "MPI TRST"), eq(apiCredentials.name, "MPI3")));

  for (const credential of credentials) {
    console.log(`${"=".repeat(70)}`);
    console.log(`📌 Credential: ${credential.name}`);
    console.log("=".repeat(70));

    try {
      const client = new AsterClient(credential);

      // Get positions from exchange
      const exchangePositions = await client.getPositions();

      // Filter for open positions (non-zero size)
      const openPositions = exchangePositions.filter((p: any) => {
        const size = Math.abs(parseFloat(p.positionAmt));
        return size > 0;
      });

      console.log(`\nOpen positions on exchange: ${openPositions.length}\n`);

      if (openPositions.length > 0) {
        console.log("Open Positions:");
        for (const pos of openPositions) {
          const size = parseFloat(pos.positionAmt);
          const side = size > 0 ? "LONG" : "SHORT";
          const absSize = Math.abs(size);
          const pnl = parseFloat(pos.unRealizedProfit);
          const pnlColor = pnl >= 0 ? "+" : "";

          console.log(`  ${pos.symbol.padEnd(15)} ${side.padEnd(5)} | Size: ${absSize.toString().padEnd(12)} | Entry: $${parseFloat(pos.entryPrice).toFixed(2).padEnd(10)} | PnL: ${pnlColor}$${pnl.toFixed(2)}`);
        }
      } else {
        console.log("No open positions on exchange");
      }

      // Get account info
      const accountInfo = await client.getAccountInfo();
      console.log(`\nAccount Balance: $${parseFloat(accountInfo.totalWalletBalance).toFixed(2)}`);
      console.log(`Available Balance: $${parseFloat(accountInfo.availableBalance).toFixed(2)}`);
      console.log(`Total Unrealized PnL: $${parseFloat(accountInfo.totalUnrealizedProfit).toFixed(2)}`);

    } catch (error: any) {
      console.error(`\n❌ Error fetching positions for ${credential.name}:`, error.message);
    }

    console.log("\n");
  }
}

checkExchangePositions()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Error:", error);
    process.exit(1);
  });
