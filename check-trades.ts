import { storage } from "./server/storage";

async function checkTrades() {
  const creds = await storage.getApiCredentials();
  console.log("Checking trades for all credentials:\n");

  for (const cred of creds) {
    const trades = await storage.getTrades(10, cred.id);
    console.log(`${cred.name} (${cred.id}):`);
    console.log(`  Total trades (last 10): ${trades.length}`);
    if (trades.length > 0) {
      console.log(`  Most recent trade:`);
      const latest = trades[0];
      console.log(`    Symbol: ${latest.symbol}`);
      console.log(`    Type: ${latest.tradeType}`);
      console.log(`    Side: ${latest.side}`);
      console.log(`    Time: ${latest.executedAt}`);
    }
    console.log("");
  }
}

checkTrades().then(() => process.exit(0));
