import { db } from "./db";
import { assetStrategyConfig, apiCredentials } from "../shared/schema";
import { eq } from "drizzle-orm";

async function checkStrategies() {
  console.log("🔍 Checking current strategies in database...\n");

  try {
    // Get all credentials
    const credentials = await db.select().from(apiCredentials);

    console.log("📋 Credentials found:");
    for (const cred of credentials) {
      console.log(`  - ${cred.name} (ID: ${cred.id})`);
    }
    console.log();

    // Get strategies for each credential
    for (const cred of credentials) {
      const strategies = await db
        .select()
        .from(assetStrategyConfig)
        .where(eq(assetStrategyConfig.credentialId, cred.id));

      console.log(`\n${cred.name} (${cred.id}):`);
      console.log(`  Total strategies: ${strategies.length}`);
      console.log(`  Enabled strategies: ${strategies.filter(s => s.enabled).length}`);

      if (strategies.length > 0) {
        console.log(`\n  Symbols:`);
        strategies.forEach(s => {
          const status = s.enabled ? '✅' : '❌';
          console.log(`    ${status} ${s.symbol} - TP: ${s.takeProfitPercent}% SL: ${s.stopLossPercent}%`);
        });
      }
    }

  } catch (error) {
    console.error("❌ Error:", error);
    throw error;
  }
}

checkStrategies()
  .then(() => {
    console.log("\n✅ Check complete");
    process.exit(0);
  })
  .catch((error) => {
    console.error("\n💥 Failed:", error);
    process.exit(1);
  });
