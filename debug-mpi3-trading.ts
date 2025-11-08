import { storage } from "./server/storage";
import { AsterClient } from "./server/aster-client";

async function debugMPI3Trading() {
  const mpi3Id = "407cb931-6376-477b-aa39-0a9f63aff0a6";

  console.log("🔍 Debugging why MPI3 is not executing trades...\n");

  // 1. Check credential
  const cred = await storage.getApiCredential(mpi3Id);
  console.log("1. Credential:");
  console.log(`   isActive: ${cred?.isActive ? '✅' : '❌'}`);

  // 2. Check trading config
  const tradingConfig = await storage.getTradingConfig(mpi3Id);
  console.log("\n2. Trading Config:");
  console.log(`   enabled: ${tradingConfig?.enabled ? '✅' : '❌'}`);
  console.log(`   hedgeModeEnabled: ${tradingConfig?.hedgeModeEnabled}`);

  // 3. Check balance
  if (cred) {
    const client = new AsterClient({
      apiKey: cred.apiKey,
      apiSecret: cred.apiSecret,
    });
    const accountInfo = await client.getAccountInfo();
    console.log("\n3. Account Balance:");
    console.log(`   Available: $${parseFloat(accountInfo.availableBalance).toFixed(2)}`);
    console.log(`   Total: $${parseFloat(accountInfo.totalBalance).toFixed(2)}`);
  }

  // 4. Check open positions
  const positions = await storage.getOpenPositions(mpi3Id);
  console.log(`\n4. Open Positions: ${positions.length}`);
  if (positions.length > 0) {
    positions.forEach(pos => {
      console.log(`   ${pos.symbol} ${pos.side} - Size: ${pos.currentSize}`);
    });
  }

  // 5. Check strategy configs
  const strategies = await storage.getAssetStrategyConfigs(mpi3Id);
  const enabledStrategies = strategies.filter(s => s.enabled);
  console.log(`\n5. Strategy Configs: ${enabledStrategies.length} enabled out of ${strategies.length} total`);

  // 6. Check recent liquidations
  const recentLiqs = await storage.getLiquidationEvents(5);
  console.log(`\n6. Recent liquidations (last 5):`);
  recentLiqs.forEach(liq => {
    const timeAgo = Math.floor((Date.now() - new Date(liq.timestamp).getTime()) / 1000 / 60);
    const hasStrategy = enabledStrategies.some(s => s.symbol === liq.pair);
    console.log(`   ${liq.pair} ${liq.side} - ${timeAgo}m ago - ${hasStrategy ? '✅ HAS STRATEGY' : '❌ NO STRATEGY'}`);
  });

  // 7. Check recent trades
  const trades = await storage.getTrades(5, mpi3Id);
  console.log(`\n7. Recent MPI3 Trades: ${trades.length}`);
  if (trades.length > 0) {
    trades.forEach(trade => {
      const timeAgo = Math.floor((Date.now() - new Date(trade.executedAt).getTime()) / 1000 / 60);
      console.log(`   ${trade.symbol} ${trade.side} - ${timeAgo}m ago`);
    });
  } else {
    console.log("   ❌ No trades found");
  }

  console.log("\n💡 Diagnosis:");
  if (!cred?.isActive) {
    console.log("   ❌ Credential is not active!");
  } else if (!tradingConfig?.enabled) {
    console.log("   ❌ Trading is disabled!");
  } else if (parseFloat((await client.getAccountInfo()).availableBalance) <= 0) {
    console.log("   ❌ No available balance!");
  } else if (enabledStrategies.length === 0) {
    console.log("   ❌ No strategy configs enabled!");
  } else {
    console.log("   ✅ Everything looks configured correctly.");
    console.log("   📝 Check your Replit console for errors during liquidation processing.");
    console.log("   Look for messages starting with [MPI3] to see if trades are being attempted.");
  }
}

debugMPI3Trading().catch(console.error);
