import { storage } from "./storage";
import { AsterClient } from "./aster-client";

async function checkBalanceFields() {
  try {
    const credentials = await storage.getApiCredentials();
    if (credentials.length === 0) {
      console.error("No credentials found");
      return;
    }

    const client = new AsterClient(credentials[0]);
    const accountInfo = await client.getAccountInfo();

    console.log("\n=== ACCOUNT BALANCE BREAKDOWN ===\n");
    console.log("Total Wallet Balance:     $" + parseFloat(accountInfo.totalWalletBalance).toFixed(2));
    console.log("Unrealized Profit:        $" + parseFloat(accountInfo.totalUnrealizedProfit).toFixed(2));
    console.log("Total Margin Balance:     $" + parseFloat(accountInfo.totalMarginBalance).toFixed(2));
    console.log("  (wallet + unrealized)");
    console.log("Available Balance:        $" + parseFloat(accountInfo.availableBalance).toFixed(2));

    console.log("\n=== WHAT WE'RE SHOWING ===");
    console.log("App shows: $" + parseFloat(accountInfo.totalWalletBalance).toFixed(2) + " (totalWalletBalance)");

    console.log("\n=== WHAT EXCHANGE PROBABLY SHOWS ===");
    console.log("Exchange UI likely shows: $" + parseFloat(accountInfo.totalMarginBalance).toFixed(2) + " (totalMarginBalance)");

    console.log("\n=== DIFFERENCE ===");
    const diff = parseFloat(accountInfo.totalMarginBalance) - parseFloat(accountInfo.totalWalletBalance);
    console.log("Difference: $" + diff.toFixed(2) + " (your unrealized PnL)");

    console.log("\n=== ASSET BREAKDOWN ===");
    accountInfo.assets.forEach(asset => {
      if (parseFloat(asset.walletBalance) > 0) {
        console.log(`\n${asset.asset}:`);
        console.log(`  Wallet: $${parseFloat(asset.walletBalance).toFixed(2)}`);
        console.log(`  Unrealized: $${parseFloat(asset.unrealizedProfit).toFixed(2)}`);
        console.log(`  Margin: $${parseFloat(asset.marginBalance).toFixed(2)}`);
        console.log(`  Available: $${parseFloat(asset.availableBalance).toFixed(2)}`);
      }
    });

  } catch (error) {
    console.error("Error:", error);
  }
}

checkBalanceFields();
