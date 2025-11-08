import { storage } from "./server/storage";

async function createMPITRSTConfigs() {
  console.log("🔧 Creating strategy configs for MPI TRST with 10X leverage...\n");

  const mpi3CredentialId = "407cb931-6376-477b-aa39-0a9f63aff0a6";
  const mpiTrstCredentialId = "21e7b4db-ce09-4064-8fa5-ebd3ed39d75d";

  // Get all MPI3 configs
  const mpi3Configs = await storage.getAssetStrategyConfigs(mpi3CredentialId);

  console.log(`Found ${mpi3Configs.length} MPI3 configs to copy\n`);

  for (const config of mpi3Configs) {
    try {
      // Create config for MPI TRST with 10X leverage
      await storage.upsertAssetStrategyConfig({
        symbol: config.symbol,
        enabled: config.enabled,
        leverage: 10, // MPI TRST uses 10X leverage
        marginType: config.marginType,
        basePositionSizePercent: config.basePositionSizePercent,
        maxPositionSizePercent: config.maxPositionSizePercent,
        takeProfitPercent: config.takeProfitPercent,
        stopLossPercent: config.stopLossPercent,
        dcaMultiplier: config.dcaMultiplier,
        maxDcaCount: config.maxDcaCount,
      }, mpiTrstCredentialId);

      console.log(`✅ ${config.symbol}: leverage=10X (copied from MPI3)`);
    } catch (error: any) {
      console.error(`❌ Failed to create config for ${config.symbol}: ${error.message}`);
    }
  }

  console.log("\n✅ MPI TRST strategy configs created!");
  console.log("\nVerifying...");

  const mpiTrstConfigs = await storage.getAssetStrategyConfigs(mpiTrstCredentialId);
  console.log(`\nMPI TRST now has ${mpiTrstConfigs.length} strategy configs:`);
  mpiTrstConfigs.forEach(c => {
    console.log(`  ${c.symbol}: leverage=${c.leverage}, enabled=${c.enabled}`);
  });
}

createMPITRSTConfigs().catch(console.error);
