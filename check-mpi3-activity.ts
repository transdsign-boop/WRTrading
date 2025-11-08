import { AsterClient } from "./server/aster-client";
import { storage } from "./server/storage";

async function checkMPI3Activity() {
  console.log("🔍 Checking MPI3 trading activity...\n");

  const credentialId = "407cb931-6376-477b-aa39-0a9f63aff0a6"; // MPI3
  const credential = await storage.getApiCredential(credentialId);

  if (!credential) {
    console.error("❌ MPI3 credential not found");
    process.exit(1);
  }

  // Check trading config
  const tradingConfig = await storage.getTradingConfig(credentialId);
  console.log("⚙️  Trading Configuration:");
  console.log(`   Enabled: ${tradingConfig?.enabled ? "✅ YES" : "❌ NO"}`);
  console.log(`   Hedge Mode: ${tradingConfig?.hedgeModeEnabled ? "✅ YES" : "❌ NO"}`);

  // Check strategy configs
  const strategies = await storage.getAssetStrategyConfigs(credentialId);
  const enabledStrategies = strategies.filter(s => s.enabled);
  console.log(`\n📋 Strategy Configs:`);
  console.log(`   Total: ${strategies.length}`);
  console.log(`   Enabled: ${enabledStrategies.length}`);

  // Check exchange positions
  const client = new AsterClient({
    apiKey: credential.apiKey,
    apiSecret: credential.apiSecret,
  });

  const positions = await client.getPositions();
  const openPositions = positions.filter(p => parseFloat(p.positionAmt) !== 0);

  console.log(`\n📊 Exchange Positions:`);
  console.log(`   Open positions: ${openPositions.length}`);

  if (openPositions.length > 0) {
    console.log(`\n   Positions:`);
    openPositions.forEach(pos => {
      const size = parseFloat(pos.positionAmt);
      const side = size > 0 ? "LONG" : "SHORT";
      console.log(`     ${pos.symbol} ${side} - Leverage: ${pos.leverage}X, Size: ${Math.abs(size)}`);
    });
  }

  // Check recent trades in database
  const recentTrades = await storage.getTrades(10, credentialId);
  console.log(`\n📈 Recent Database Trades:`);
  console.log(`   Last 10 trades: ${recentTrades.length}`);

  if (recentTrades.length > 0) {
    console.log(`\n   Latest trades:`);
    recentTrades.slice(0, 5).forEach(trade => {
      console.log(`     ${trade.symbol} ${trade.side} - ${trade.tradeType} @ $${trade.price} (${new Date(trade.executedAt).toLocaleString()})`);
    });
  }

  // Check account balance
  const accountInfo = await client.getAccountInfo();
  console.log(`\n💰 Account Balance:`);
  console.log(`   Available: $${parseFloat(accountInfo.availableBalance).toFixed(2)}`);
  console.log(`   Total: $${parseFloat(accountInfo.totalBalance).toFixed(2)}`);
}

checkMPI3Activity().catch(console.error);
