import { storage } from "./server/storage";

async function checkMPI3() {
  const mpi3Id = "407cb931-6376-477b-aa39-0a9f63aff0a6";

  console.log("🔍 Checking why MPI3 is not trading...\n");

  // Check credential status
  const cred = await storage.getApiCredential(mpi3Id);
  console.log(`Credential: ${cred?.name}`);
  console.log(`  isActive: ${cred?.isActive ? '✅' : '❌'}`);

  // Check trading config
  const config = await storage.getTradingConfig(mpi3Id);
  console.log(`\nTrading Config:`);
  console.log(`  enabled: ${config?.enabled ? '✅' : '❌'}`);

  // Check strategy configs
  const strategies = await storage.getAssetStrategyConfigs(mpi3Id);
  console.log(`\nStrategy Configs: ${strategies.length} symbols`);
  const enabledStrategies = strategies.filter(s => s.enabled);
  console.log(`  Enabled: ${enabledStrategies.length}`);
  console.log(`  Disabled: ${strategies.length - enabledStrategies.length}`);

  if (enabledStrategies.length > 0) {
    console.log(`\n  Enabled symbols:`);
    enabledStrategies.slice(0, 5).forEach(s => {
      console.log(`    ${s.symbol} - ${s.leverage}X leverage`);
    });
    if (enabledStrategies.length > 5) {
      console.log(`    ... and ${enabledStrategies.length - 5} more`);
    }
  }

  // Check recent liquidations
  const recentLiqs = await storage.getLiquidationEvents(10);
  console.log(`\n\nRecent liquidations (last 10):`);
  recentLiqs.forEach(liq => {
    const timeAgo = Math.floor((Date.now() - new Date(liq.timestamp).getTime()) / 1000 / 60);
    const inConfig = enabledStrategies.some(s => s.symbol === liq.pair);
    console.log(`  ${liq.pair} ${liq.side} - ${timeAgo}m ago ${inConfig ? '✅ IN CONFIG' : '❌ NOT IN CONFIG'}`);
  });
}

checkMPI3().catch(console.error);
