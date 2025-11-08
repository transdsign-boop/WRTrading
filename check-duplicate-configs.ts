import { db } from "./server/db";
import { assetStrategyConfig, apiCredentials } from "@shared/schema";
import { eq } from "drizzle-orm";

async function checkDuplicateConfigs() {
  console.log("=== CHECKING FOR DUPLICATE ASSET STRATEGY CONFIGS ===\n");

  // Get all credentials
  const creds = await db.select().from(apiCredentials);
  console.log(`Found ${creds.length} credentials:\n`);

  for (const cred of creds) {
    console.log(`${cred.name} (ID: ${cred.id})`);
  }
  console.log();

  // Get all asset strategy configs
  const configs = await db.select().from(assetStrategyConfig);
  console.log(`\nFound ${configs.length} total asset strategy configs\n`);

  // Group by symbol to find duplicates
  const bySymbol = new Map<string, any[]>();

  for (const config of configs) {
    if (!bySymbol.has(config.symbol)) {
      bySymbol.set(config.symbol, []);
    }
    bySymbol.get(config.symbol)!.push(config);
  }

  // Find symbols with multiple configs
  console.log("=== SYMBOLS WITH MULTIPLE CONFIGS ===\n");

  for (const [symbol, symbolConfigs] of bySymbol) {
    if (symbolConfigs.length > 1) {
      console.log(`${symbol}:`);

      for (const config of symbolConfigs) {
        const cred = creds.find(c => c.id === config.credentialId);
        console.log(`  Credential: ${cred?.name || 'UNKNOWN'}`);
        console.log(`    TP: ${config.takeProfitPercent}%`);
        console.log(`    SL: ${config.stopLossPercent}%`);
        console.log(`    Enabled: ${config.enabled}`);
        console.log();
      }
    }
  }

  // Check for specific symbols the user mentioned
  console.log("\n=== CHECKING SPECIFIC CREDENTIALS ===\n");

  const mpi2 = creds.find(c => c.name === "MPI2");
  const mpi3 = creds.find(c => c.name === "MPI3");

  if (mpi2) {
    console.log(`MPI2 (${mpi2.id}) configs:`);
    const mpi2Configs = await db
      .select()
      .from(assetStrategyConfig)
      .where(eq(assetStrategyConfig.credentialId, mpi2.id));

    console.log(`  Total configs: ${mpi2Configs.length}`);
    console.log(`  Sample configs:`);
    mpi2Configs.slice(0, 5).forEach(c => {
      console.log(`    ${c.symbol}: TP=${c.takeProfitPercent}%, SL=${c.stopLossPercent}%`);
    });
    console.log();
  }

  if (mpi3) {
    console.log(`MPI3 (${mpi3.id}) configs:`);
    const mpi3Configs = await db
      .select()
      .from(assetStrategyConfig)
      .where(eq(assetStrategyConfig.credentialId, mpi3.id));

    console.log(`  Total configs: ${mpi3Configs.length}`);
    console.log(`  Sample configs:`);
    mpi3Configs.slice(0, 5).forEach(c => {
      console.log(`    ${c.symbol}: TP=${c.takeProfitPercent}%, SL=${c.stopLossPercent}%`);
    });
    console.log();
  }

  process.exit(0);
}

checkDuplicateConfigs().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
