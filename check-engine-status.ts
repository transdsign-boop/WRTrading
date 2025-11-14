import { db } from "./server/db";
import { tradingConfig, apiCredentials } from "@shared/schema";
import { eq } from "drizzle-orm";

async function checkEngineStatus() {
  console.log("=== CHECKING ENGINE STATUS ===\n");

  // Get all credentials
  const creds = await db
    .select()
    .from(apiCredentials);

  console.log(`Found ${creds.length} API credential(s)\n`);

  // Get trading configs
  for (const cred of creds) {
    console.log(`\n📊 Credential: ${cred.name} (${cred.id})`);
    console.log(`   Active: ${cred.isActive}`);

    const config = await db
      .select()
      .from(tradingConfig)
      .where(eq(tradingConfig.credentialId, cred.id))
      .limit(1);

    if (config.length > 0) {
      console.log(`   Trading enabled: ${config[0].enabled}`);
      console.log(`   Hedge mode: ${config[0].hedgeModeEnabled}`);
      console.log(`   Max concurrent positions: ${config[0].maxConcurrentPositions}`);
    } else {
      console.log(`   ⚠️  No trading config found`);
    }
  }

  process.exit(0);
}

checkEngineStatus().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
