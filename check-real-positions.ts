import { storage } from "./server/storage";
import { AsterClient } from "./server/aster-client";

async function checkRealPositions() {
  console.log("🔍 Checking REAL (non-zero) exchange positions...\n");

  const credentials = await storage.getApiCredentials();

  for (const cred of credentials) {
    console.log(`📊 ${cred.name} (${cred.id}):`);

    const client = new AsterClient({
      apiKey: cred.apiKey,
      apiSecret: cred.apiSecret,
    });

    try {
      // Get account info
      const accountInfo = await client.getAccountInfo();
      console.log(`   Balance: $${parseFloat(accountInfo.availableBalance).toFixed(2)} available`);
      console.log(`   Total: $${parseFloat(accountInfo.totalBalance).toFixed(2)}`);

      // Get actual positions from exchange
      const allPositions = await client.getPositions();

      // Filter only real positions (non-zero qty)
      const realPositions = allPositions.filter(pos => {
        const qty = Math.abs(parseFloat(pos.positionAmt));
        return qty > 0;
      });

      console.log(`   Real positions on exchange: ${realPositions.length} (out of ${allPositions.length} total slots)\n`);

      if (realPositions.length > 0) {
        realPositions.forEach(pos => {
          const notional = Math.abs(parseFloat(pos.notional));
          const qty = Math.abs(parseFloat(pos.positionAmt));
          const side = parseFloat(pos.positionAmt) > 0 ? 'LONG' : 'SHORT';
          console.log(`      ${pos.symbol} ${side}`);
          console.log(`         Qty: ${qty}, Entry: $${pos.entryPrice}`);
          console.log(`         Notional: $${notional.toFixed(2)}`);
          console.log(`         PnL: $${parseFloat(pos.unrealizedProfit).toFixed(2)}\n`);
        });
      } else {
        console.log(`      ✅ No open positions\n`);
      }
    } catch (error: any) {
      console.log(`   ❌ Error: ${error.message}\n`);
    }
  }
}

checkRealPositions().catch(console.error);
