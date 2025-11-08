import { storage } from "./server/storage";

async function checkEngines() {
  console.log("🔍 Checking which engines are running...\n");

  const credentials = await storage.getApiCredentials();

  for (const cred of credentials) {
    console.log(`${cred.name}:`);
    console.log(`  Credential ID: ${cred.id}`);
    console.log(`  isActive: ${cred.isActive ? '✅' : '❌'}`);

    const config = await storage.getTradingConfig(cred.id);
    console.log(`  Trading enabled: ${config?.enabled ? '✅' : '❌'}`);
    console.log();
  }

  console.log("📊 If both credentials are active and trading is enabled,");
  console.log("   then BOTH should be receiving liquidations.");
  console.log("   Check your Replit console for startup errors.\n");
}

checkEngines().catch(console.error);
