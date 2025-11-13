import { AsterClient } from './server/aster-client.js';
import { storage } from './server/storage.js';

async function checkAllOrders() {
  const credentials = await storage.getApiCredentials();
  const mpi = credentials.find(c => c.name === 'MPI');

  if (!mpi) {
    console.log('MPI credential not found');
    return;
  }

  const client = new AsterClient({
    apiKey: mpi.apiKey,
    apiSecret: mpi.apiSecret
  });

  // Get all positions
  const positions = await client.getPositions();
  const openPositions = positions.filter(p => Math.abs(parseFloat(p.positionAmt)) > 0);

  console.log('\n=== CHECKING ALL ORDERS ===\n');

  let totalOrderMargin = 0;

  for (const pos of openPositions) {
    console.log(`\n${pos.symbol}:`);
    const orders = await client.getOpenOrders(pos.symbol);

    console.log(`  Total orders: ${orders.length}`);

    for (const order of orders) {
      console.log(`\n  Order ${order.orderId}:`);
      console.log(`    Type: ${order.type}`);
      console.log(`    Side: ${order.side}`);
      console.log(`    Quantity: ${order.origQty}`);
      console.log(`    Price: ${order.price || order.stopPrice || 'N/A'}`);
      console.log(`    Status: ${order.status}`);
      console.log(`    PositionSide: ${order.positionSide}`);

      // Check if it's a TP/SL order
      const isTpSl = order.type === 'LIMIT' || order.type === 'STOP_MARKET' ||
                     order.type === 'TAKE_PROFIT' || order.type === 'TAKE_PROFIT_MARKET';
      console.log(`    Is TP/SL: ${isTpSl}`);
      console.log(`    ReduceOnly: ${(order as any).reduceOnly}`);

      // Try to calculate margin impact
      if (!isTpSl && !(order as any).reduceOnly) {
        const qty = parseFloat(order.origQty);
        const price = parseFloat(order.price || order.stopPrice || '0');
        const notional = qty * price;
        const leverage = parseInt(pos.leverage);
        const margin = notional / leverage;

        console.log(`    ⚠️  NON-REDUCE-ONLY ORDER - Margin impact: $${margin.toFixed(2)}`);
        totalOrderMargin += margin;
      }
    }
  }

  console.log(`\n=== TOTAL ORDER MARGIN IMPACT: $${totalOrderMargin.toFixed(2)} ===`);

  if (totalOrderMargin > 10) {
    console.log('\n⚠️  WARNING: Found orders consuming margin!');
    console.log('This could explain the discrepancy.');
  } else {
    console.log('\n✅ No orders consuming significant margin.');
    console.log('The $3,120 calculation is likely an exchange UI feature.');
  }
}

checkAllOrders().catch(console.error);
