import { storage } from "./server/storage";

async function checkLeverage() {
  const configs = await storage.getAssetStrategyConfigs();
  console.log('Asset Strategy Configs:');
  configs.forEach(c => {
    console.log(`  ${c.symbol}: leverage=${c.leverage}, credentialId=${c.credentialId}`);
  });

  const credentials = await storage.getApiCredentials();
  console.log('\nAPI Credentials:');
  credentials.forEach(c => {
    console.log(`  ${c.id}: ${c.name}`);
  });
}

checkLeverage().catch(console.error);
