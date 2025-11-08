import { storage } from "./server/storage";
import { AsterClient } from "./server/aster-client";

async function fixLeverage() {
  console.log("🔧 Fixing MPI TRST leverage from 20X to 10X...\n");

  // Get MPI TRST credential
  const credential = await storage.getApiCredential("21e7b4db-ce09-4064-8fa5-ebd3ed39d75d");
  if (!credential) {
    console.error("❌ MPI TRST credential not found");
    process.exit(1);
  }

  const client = new AsterClient({
    apiKey: credential.apiKey,
    apiSecret: credential.apiSecret,
  });

  // Symbols that need to be changed from 20X to 10X
  const symbolsToFix = [
    "ETHUSDT",
    "SUIUSDT",
    "AVNTUSDT",
    "BTCUSDT",
    "ASTERUSDT"
  ];

  for (const symbol of symbolsToFix) {
    try {
      console.log(`  Changing ${symbol} leverage to 10X...`);
      await client.setLeverage(symbol, 10);
      console.log(`  ✅ ${symbol} set to 10X`);
    } catch (error: any) {
      console.error(`  ⚠️  ${symbol} failed: ${error.message}`);
    }
  }

  console.log("\n✅ Leverage fix complete!");
}

fixLeverage().catch(console.error);
