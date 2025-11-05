import { db } from "./db";
import { tradingConfig, apiCredentials } from "@shared/schema";
import { AsterClient } from "./aster-client";

async function checkInitialBalance() {
  console.log("=== CHECKING INITIAL BALANCE ===\n");

  // Get trading config
  const config = await db.select().from(tradingConfig).limit(1);

  if (config.length > 0 && config[0].initialBalance) {
    console.log(`Initial Balance (stored): $${config[0].initialBalance}`);
  } else {
    console.log("Initial Balance: NOT SET");
  }

  // Get current balance from exchange
  const credsList = await db.select().from(apiCredentials).limit(1);
  if (credsList.length > 0) {
    const client = new AsterClient(credsList[0]);
    const accountInfo = await client.getAccountInfo();
    console.log(`Current Balance (exchange): $${accountInfo.totalWalletBalance}`);

    if (config.length > 0 && config[0].initialBalance) {
      const initial = parseFloat(config[0].initialBalance);
      const current = parseFloat(accountInfo.totalWalletBalance);
      const profitPercent = ((current - initial) / initial) * 100;
      console.log(`\nProfit: $${(current - initial).toFixed(2)}`);
      console.log(`Profit Percentage: ${profitPercent.toFixed(2)}%`);
    }
  }

  process.exit(0);
}

checkInitialBalance().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
