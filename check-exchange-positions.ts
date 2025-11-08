import { storage } from "./server/storage";
import { AsterClient } from "./server/aster-client";

async function checkExchangePositions() {
  console.log("🔍 Checking ACTUAL exchange positions...\n");

  const credentials = await storage.getApiCredentials();

  for (const cred of credentials) {
    console.log(`\n📊 ${cred.name} (${cred.id}):`);

    const client = new AsterClient({
      apiKey: cred.apiKey,
      apiSecret: cred.apiSecret,
    });

    try {
      // Get account info
      const accountInfo = await client.getAccountInfo();
      console.log(`   Balance: $${parseFloat(accountInfo.availableBalance).toFixed(2)} available / $${parseFloat(accountInfo.totalBalance).toFixed(2)} total`);

      // Get actual positions from exchange
      const positions = await client.getPositions();
      console.log(`   Exchange positions: ${positions.length}`);

      if (positions.length > 0) {
        positions.forEach(pos => {
          const notional = Math.abs(parseFloat(pos.notional));
          const qty = Math.abs(parseFloat(pos.positionAmt));
          console.log(`      ${pos.symbol} ${parseFloat(pos.positionAmt) > 0 ? 'LONG' : 'SHORT'}`);
          console.log(`         Qty: ${qty}, Entry: $${pos.entryPrice}, Notional: $${notional.toFixed(2)}`);
          console.log(`         UnrealizedPnL: $${parseFloat(pos.unrealizedProfit).toFixed(2)}`);
        });
      } else {
        console.log(`      None`);
      }
    } catch (error: any) {
      console.log(`   Error: ${error.message}`);
    }
  }
}

checkExchangePositions().catch(console.error);
