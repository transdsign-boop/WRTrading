import { storage } from "./server/storage";

async function checkSymbolConfigs() {
  const credentialId = "407cb931-6376-477b-aa39-0a9f63aff0a6"; // MPI3
  const symbols = ["MMTUSDT", "BTCUSDT", "ASTERUSDT", "ETHUSDT"];

  console.log("🔍 Checking strategy configs for recent liquidations:\n");

  for (const symbol of symbols) {
    const config = await storage.getAssetStrategyConfig(symbol, credentialId);
    if (config) {
      console.log(`${symbol}:`);
      console.log(`  ✅ Enabled: ${config.enabled}`);
      console.log(`  Leverage: ${config.leverage}X`);
    } else {
      console.log(`${symbol}:`);
      console.log(`  ❌ NO STRATEGY CONFIG - Bot will skip this symbol!`);
    }
    console.log("");
  }

  // Check max positions risk setting
  const tradingConfig = await storage.getTradingConfig(credentialId);
  console.log("⚙️  Risk Settings:");
  console.log(`  Max Positions: ${tradingConfig?.maxOpenPositions ?? 'unlimited'}`);
  console.log(`  Max Position Size: ${tradingConfig?.maxPositionSizePercent ?? 'N/A'}%`);
}

checkSymbolConfigs().catch(console.error);
