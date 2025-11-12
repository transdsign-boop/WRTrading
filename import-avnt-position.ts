import { storage } from "./server/storage";
import { AsterClient } from "./server/aster-client";

async function importAVNTPosition() {
  console.log("🔧 Importing AVNTUSDT position for MPI TRST...\n");

  const credentialId = "21e7b4db-ce09-4064-8fa5-ebd3ed39d75d";
  const credential = await storage.getApiCredential(credentialId);

  if (!credential) {
    console.error("❌ MPI TRST credential not found");
    process.exit(1);
  }

  const client = new AsterClient({
    apiKey: credential.apiKey,
    apiSecret: credential.apiSecret,
  });

  // Get exchange position
  const positions = await client.getPositions();
  const avntPos = positions.find(p => p.symbol === "AVNTUSDT" && parseFloat(p.positionAmt) !== 0);

  if (!avntPos) {
    console.log("❌ No AVNTUSDT position found on exchange");
    process.exit(0);
  }

  const size = parseFloat(avntPos.positionAmt);
  const side = size > 0 ? "LONG" : "SHORT";
  const entryPrice = parseFloat(avntPos.entryPrice);
  const exchangeLeverage = parseInt(avntPos.leverage);

  console.log(`📊 Found: ${avntPos.symbol} ${side}`);
  console.log(`   Size: ${Math.abs(size)}`);
  console.log(`   Entry: $${entryPrice}`);
  console.log(`   Exchange leverage: ${exchangeLeverage}X`);

  // Get strategy config for leverage, margin type, and TP/SL
  const strategyConfig = await storage.getAssetStrategyConfig("AVNTUSDT", credentialId);

  // CRITICAL: Use strategy config values if available, otherwise use exchange values as fallback
  const leverage = strategyConfig ? strategyConfig.leverage : exchangeLeverage;
  const marginType = strategyConfig ? strategyConfig.marginType : "isolated";
  const tpPercent = strategyConfig ? parseFloat(strategyConfig.takeProfitPercent) : 1.0;
  const slPercent = strategyConfig ? parseFloat(strategyConfig.stopLossPercent) : 10.0;

  console.log(`   Config: ${leverage}X ${marginType} (strategy config)`);
  if (!strategyConfig) {
    console.log(`   ⚠️  No strategy config found, using exchange values as fallback`);
  } else if (exchangeLeverage !== leverage) {
    console.log(`   ⚠️  Exchange leverage (${exchangeLeverage}X) differs from config (${leverage}X)`);
  }

  const tpPrice = side === "LONG"
    ? entryPrice * (1 + tpPercent / 100)
    : entryPrice * (1 - tpPercent / 100);
  const slPrice = side === "LONG"
    ? entryPrice * (1 - slPercent / 100)
    : entryPrice * (1 + slPercent / 100);

  // Create position record with strategy config values
  await storage.createPosition({
    symbol: avntPos.symbol,
    side,
    entryPrice: avntPos.entryPrice,
    currentPrice: avntPos.markPrice,
    currentSize: Math.abs(size).toString(),
    totalCostUsd: (Math.abs(size) * entryPrice / leverage).toString(),
    leverage, // Use value from strategy config
    marginType, // Use value from strategy config
    takeProfitPrice: tpPrice.toString(),
    stopLossPrice: slPrice.toString(),
    unrealizedPnl: avntPos.unRealizedProfit,
    realizedPnl: "0",
    status: "OPEN",
    source: "IMPORTED",
    asterPositionId: null,
    takeProfitOrderId: null,
    stopLossOrderId: null,
  }, credentialId);

  console.log(`✅ Imported AVNTUSDT ${side} position to database`);
}

importAVNTPosition().catch(console.error);
