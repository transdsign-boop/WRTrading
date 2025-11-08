import { storage } from "./server/storage";

async function checkConfig() {
  const credentialId = "407cb931-6376-477b-aa39-0a9f63aff0a6"; // MPI3

  console.log("🔍 Checking MPI3 trading configuration in detail...\n");

  // Check trading config
  const config = await storage.getTradingConfig(credentialId);

  console.log("Trading Config:");
  console.log(`  enabled: ${config?.enabled}`);
  console.log(`  hedgeModeEnabled: ${config?.hedgeModeEnabled}`);
  console.log(`  maxOpenPositions: ${config?.maxOpenPositions}`);
  console.log(`  maxPositionSizePercent: ${config?.maxPositionSizePercent}`);
  console.log(`  cooldownMinutes: ${config?.cooldownMinutes}`);

  // Check credential
  const credential = await storage.getApiCredential(credentialId);
  console.log(`\nCredential:`);
  console.log(`  name: ${credential?.name}`);
  console.log(`  isActive: ${credential?.isActive}`);
}

checkConfig().catch(console.error);
