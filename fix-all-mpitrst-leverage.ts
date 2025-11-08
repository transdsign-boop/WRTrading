import { AsterClient } from "./server/aster-client";
import { storage } from "./server/storage";

async function fixAllLeverage() {
  console.log("🔧 Fixing all MPI TRST positions from 20X to 10X...\n");

  const credentialId = "21e7b4db-ce09-4064-8fa5-ebd3ed39d75d";
  const credential = await storage.getApiCredential(credentialId);

  if (!credential) {
    console.error("❌ MPI TRST credential not found");
    process.exit(1);
  }

  const client = new AsterClient({
    apiKey: credential.apiKey,
    apiSecret: credential.apiSecret,
  });

  // Get all open positions
  const positions = await client.getPositions();
  const openPositions = positions.filter(p => parseFloat(p.positionAmt) !== 0);

  // Find positions with 20X leverage
  const needsFix = openPositions.filter(p => parseInt(p.leverage) === 20);

  console.log(`Found ${needsFix.length} positions to fix:\n`);

  // Get unique symbols that need leverage change
  const symbolsToFix = [...new Set(needsFix.map(p => p.symbol))];

  let successCount = 0;
  let failCount = 0;
  const failures: string[] = [];

  for (const symbol of symbolsToFix) {
    try {
      console.log(`  Changing ${symbol} leverage to 10X...`);
      await client.setLeverage(symbol, 10);
      console.log(`  ✅ ${symbol} set to 10X`);
      successCount++;
    } catch (error: any) {
      console.error(`  ❌ ${symbol} failed: ${error.message}`);
      failures.push(`${symbol}: ${error.message}`);
      failCount++;
    }
  }

  console.log(`\n📊 Summary:`);
  console.log(`  ✅ Successfully changed: ${successCount}`);
  console.log(`  ❌ Failed: ${failCount}`);

  if (failures.length > 0) {
    console.log(`\n⚠️  Failed symbols (likely need more margin or to close positions):`);
    failures.forEach(f => console.log(`  - ${f}`));
  }

  console.log("\n✅ Leverage fix complete!");
}

fixAllLeverage().catch(console.error);
