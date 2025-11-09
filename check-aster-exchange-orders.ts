import { storage } from './server/storage';
import { AsterClient } from './server/aster-client';

async function checkExchangeOrders() {
  const credentialId = '407cb931-6376-477b-aa39-0a9f63aff0a6'; // MPI3
  const symbol = 'ASTERUSDT';

  // Get credentials
  const credential = await storage.getApiCredential(credentialId);
  if (!credential) {
    console.log('Credential not found');
    return;
  }

  const asterClient = new AsterClient({
    apiKey: credential.apiKey,
    apiSecret: credential.apiSecret,
  });

  // Get position from DB
  const positions = await storage.getOpenPositions(credentialId);
  const asterPos = positions.find(p => p.symbol === symbol);

  if (asterPos) {
    console.log('DB Position:');
    console.log('  Entry Price:', asterPos.entryPrice);
    console.log('  TP Price:', asterPos.takeProfitPrice);
    console.log('  TP Order ID:', asterPos.takeProfitOrderId);
    console.log('');

    // Get exchange position
    const allPositions = await asterClient.getPositions(false);
    const exchangePos = allPositions.find(p => p.symbol === symbol);
    console.log('Exchange Position:');
    console.log('  Entry Price:', exchangePos?.entryPrice);
    console.log('  Position Amount:', exchangePos?.positionAmt);
    console.log('');

    // Get open orders
    const orders = await asterClient.getOpenOrders(symbol);
    console.log('Open Orders on Exchange:');
    for (const order of orders) {
      console.log(`  Order ID: ${order.orderId}`);
      console.log(`    Type: ${order.type}`);
      console.log(`    Side: ${order.side}`);
      console.log(`    Stop Price: ${order.stopPrice}`);
      console.log(`    Price: ${order.price}`);
      console.log(`    Quantity: ${order.origQty}`);

      // Calculate TP% if it's a TP order
      if (exchangePos?.entryPrice) {
        const entry = parseFloat(exchangePos.entryPrice);
        const orderPrice = parseFloat(order.stopPrice || order.price);
        const tpPercent = Math.abs(((orderPrice - entry) / entry) * 100);
        console.log(`    Distance from entry: ${tpPercent.toFixed(2)}%`);
      }
      console.log('');
    }
  }
}

checkExchangeOrders().catch(console.error);
