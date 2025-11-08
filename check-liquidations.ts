import { storage } from "./server/storage";

async function checkLiquidations() {
  console.log("🔍 Checking recent liquidation activity...\n");

  // Get recent liquidations
  const recentLiqs = await storage.getLiquidationEvents(20);

  console.log(`📊 Last 20 liquidations:\n`);

  if (recentLiqs.length === 0) {
    console.log("   ❌ No liquidations in database!");
  } else {
    recentLiqs.forEach(liq => {
      const sizeUsd = parseFloat(liq.amount) * parseFloat(liq.price);
      const timeAgo = Math.floor((Date.now() - new Date(liq.timestamp).getTime()) / 1000 / 60);
      console.log(`   ${liq.pair} ${liq.side} - $${sizeUsd.toFixed(2)} - ${timeAgo}m ago`);
    });
  }

  // Check MPI3 credential
  const credentialId = "407cb931-6376-477b-aa39-0a9f63aff0a6";

  // Get strategy for a common symbol
  const ethStrategy = await storage.getAssetStrategyConfig("ETHUSDT", credentialId);

  if (ethStrategy) {
    console.log(`\n⚙️  ETHUSDT Strategy Config:`);
    console.log(`   Enabled: ${ethStrategy.enabled}`);
    console.log(`   Leverage: ${ethStrategy.leverage}X`);
    console.log(`   Base Position Size: ${ethStrategy.basePositionSizePercent}%`);
    console.log(`   Max Position Size: ${ethStrategy.maxPositionSizePercent}%`);

    // Calculate what size trade would be with $10 balance
    const availableBalance = 10;
    const leverage = ethStrategy.leverage;
    const basePercent = parseFloat(ethStrategy.basePositionSizePercent);

    const baseSize = (availableBalance * leverage * basePercent) / 100;
    console.log(`\n💰 With $10 balance at ${leverage}X leverage:`);
    console.log(`   Buying power: $${availableBalance * leverage}`);
    console.log(`   Base position size (${basePercent}%): $${baseSize.toFixed(2)}`);
  }
}

checkLiquidations().catch(console.error);
