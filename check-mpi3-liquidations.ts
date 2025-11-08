import { storage } from "./server/storage";

async function checkLiquidations() {
  console.log("🔍 Checking MPI3 liquidation processing...\n");

  const credentialId = "407cb931-6376-477b-aa39-0a9f63aff0a6"; // MPI3

  // Check recent liquidations
  const recentLiqs = await storage.getLiquidationEvents(10);
  console.log(`📊 Last 10 liquidations in database:\n`);
  recentLiqs.forEach(liq => {
    const sizeUsd = parseFloat(liq.amount) * parseFloat(liq.price);
    const timeAgo = Math.floor((Date.now() - new Date(liq.timestamp).getTime()) / 1000 / 60);
    console.log(`   ${liq.pair} ${liq.side} - $${sizeUsd.toFixed(2)} - ${timeAgo}m ago`);
  });

  // Check if MPI3 has strategy configs for recent symbols
  console.log(`\n🔍 Checking strategy configs:\n`);
  const symbols = [...new Set(recentLiqs.map(l => l.pair))].slice(0, 5);
  for (const symbol of symbols) {
    const config = await storage.getAssetStrategyConfig(symbol, credentialId);
    console.log(`   ${symbol}: ${config ? `✅ Enabled=${config.enabled}, Leverage=${config.leverage}X` : '❌ NO CONFIG'}`);
  }

  // Check recent trades
  const recentTrades = await storage.getTrades(5, credentialId);
  console.log(`\n📈 Recent MPI3 trades:\n`);
  if (recentTrades.length === 0) {
    console.log(`   ❌ No trades found`);
  } else {
    recentTrades.forEach(trade => {
      const timeAgo = Math.floor((Date.now() - new Date(trade.executedAt).getTime()) / 1000 / 60);
      console.log(`   ${trade.symbol} ${trade.side} - ${trade.tradeType} - ${timeAgo}m ago`);
    });
  }

  // Check MPI3 balance
  const credential = await storage.getApiCredential(credentialId);
  if (credential) {
    const { AsterClient } = await import("./server/aster-client");
    const client = new AsterClient({
      apiKey: credential.apiKey,
      apiSecret: credential.apiSecret,
    });
    const accountInfo = await client.getAccountInfo();
    console.log(`\n💰 MPI3 Balance:`);
    console.log(`   Available: $${parseFloat(accountInfo.availableBalance).toFixed(2)}`);
    console.log(`   Total: $${parseFloat(accountInfo.totalBalance).toFixed(2)}`);
  }
}

checkLiquidations().catch(console.error);
