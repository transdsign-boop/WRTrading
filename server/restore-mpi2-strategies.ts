import { db } from "./db";
import { assetStrategyConfig, apiCredentials } from "../shared/schema";
import { eq } from "drizzle-orm";

async function restoreMPI2Strategies() {
  console.log("🔄 Restoring MPI2 strategies...\n");

  try {
    // Get MPI2 and MPI4 credentials
    const allCredentials = await db.select().from(apiCredentials);

    const mpi2 = allCredentials.find(c => c.name === "MPI2");
    const mpi4 = allCredentials.find(c => c.name === "MPI4");

    if (!mpi2) {
      throw new Error("MPI2 credential not found");
    }
    if (!mpi4) {
      throw new Error("MPI4 credential not found");
    }

    console.log(`MPI2 ID: ${mpi2.id}`);
    console.log(`MPI4 ID: ${mpi4.id}\n`);

    // Get all MPI4 strategies
    const mpi4Strategies = await db
      .select()
      .from(assetStrategyConfig)
      .where(eq(assetStrategyConfig.credentialId, mpi4.id));

    console.log(`Found ${mpi4Strategies.length} strategies in MPI4\n`);

    // Get current MPI2 strategies
    const currentMPI2Strategies = await db
      .select()
      .from(assetStrategyConfig)
      .where(eq(assetStrategyConfig.credentialId, mpi2.id));

    const existingSymbols = new Set(currentMPI2Strategies.map(s => s.symbol));
    console.log(`MPI2 currently has ${currentMPI2Strategies.length} strategies: ${Array.from(existingSymbols).join(', ')}\n`);

    let added = 0;
    let skipped = 0;

    // Copy each MPI4 strategy to MPI2 if it doesn't exist
    for (const strategy of mpi4Strategies) {
      if (existingSymbols.has(strategy.symbol)) {
        console.log(`⏭️  Skipping ${strategy.symbol} - already exists`);
        skipped++;
        continue;
      }

      console.log(`➕ Adding ${strategy.symbol} to MPI2`);

      await db.insert(assetStrategyConfig).values({
        credentialId: mpi2.id,
        symbol: strategy.symbol,
        enabled: strategy.enabled,
        takeProfitPercent: strategy.takeProfitPercent,
        stopLossPercent: strategy.stopLossPercent,
        leverage: strategy.leverage,
        marginType: strategy.marginType,
        minLiquidationPercentile: strategy.minLiquidationPercentile,
        basePositionSizePercent: strategy.basePositionSizePercent,
        dcaMultiplier: strategy.dcaMultiplier,
        maxPositionSizePercent: strategy.maxPositionSizePercent,
        cooldownSeconds: strategy.cooldownSeconds,
      });

      added++;
    }

    // Get final count
    const finalStrategies = await db
      .select()
      .from(assetStrategyConfig)
      .where(eq(assetStrategyConfig.credentialId, mpi2.id));

    console.log(`\n✅ Restoration complete!`);
    console.log(`   Added: ${added} strategies`);
    console.log(`   Skipped: ${skipped} strategies (already existed)`);
    console.log(`   Total MPI2 strategies now: ${finalStrategies.length}`);
    console.log(`   Enabled: ${finalStrategies.filter(s => s.enabled).length}`);

  } catch (error) {
    console.error("❌ Error:", error);
    throw error;
  }
}

restoreMPI2Strategies()
  .then(() => {
    console.log("\n🎉 Script finished successfully");
    process.exit(0);
  })
  .catch((error) => {
    console.error("\n💥 Script failed:", error);
    process.exit(1);
  });
