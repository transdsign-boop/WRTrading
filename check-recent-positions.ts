import { storage } from "./server/storage";

async function checkRecentPositions() {
  console.log("🔍 Checking recent positions by credential...\n");

  const credentials = await storage.getApiCredentials();

  for (const cred of credentials) {
    console.log(`\n📊 ${cred.name} (${cred.id}):`);
    console.log(`   Active: ${cred.isActive ? '✅' : '❌'}`);

    // Check trading config
    const config = await storage.getTradingConfig(cred.id);
    console.log(`   Trading enabled: ${config?.enabled ? '✅' : '❌'}`);

    // Check recent positions
    const positions = await storage.getPositions(cred.id);
    console.log(`   Open positions: ${positions.length}`);
    positions.forEach(pos => {
      const sizeUsd = parseFloat(pos.amount) * parseFloat(pos.entryPrice);
      console.log(`      ${pos.symbol} ${pos.side} - Entry: $${pos.entryPrice} - Size: $${sizeUsd.toFixed(2)}`);
    });

    // Check recent trades
    const trades = await storage.getTrades(5, cred.id);
    console.log(`   Recent trades (last 5):`);
    if (trades.length === 0) {
      console.log(`      None`);
    } else {
      trades.forEach(trade => {
        const timeAgo = Math.floor((Date.now() - new Date(trade.executedAt).getTime()) / 1000 / 60);
        console.log(`      ${trade.symbol} ${trade.side} @ $${trade.price} - ${timeAgo}m ago`);
      });
    }

    // Check balance
    const { AsterClient } = await import("./server/aster-client");
    const client = new AsterClient({
      apiKey: cred.apiKey,
      apiSecret: cred.apiSecret,
    });
    try {
      const accountInfo = await client.getAccountInfo();
      console.log(`   Balance: $${parseFloat(accountInfo.availableBalance).toFixed(2)} available / $${parseFloat(accountInfo.totalBalance).toFixed(2)} total`);
    } catch (error: any) {
      console.log(`   Balance: Error - ${error.message}`);
    }
  }
}

checkRecentPositions().catch(console.error);
