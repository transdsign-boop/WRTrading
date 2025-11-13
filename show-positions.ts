import { AsterClient } from './server/aster-client.js';
import { storage } from './server/storage.js';

async function showPositions() {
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

  const positions = await client.getPositions();
  const openPos = positions.filter(p => Math.abs(parseFloat(p.positionAmt)) > 0);

  console.log('\n=== CURRENT OPEN POSITIONS ===\n');
  for (const pos of openPos) {
    console.log(`${pos.symbol} ${pos.positionSide}: ${pos.positionAmt} @ ${pos.entryPrice}`);

    // Check orders for this symbol
    const orders = await client.getOpenOrders(pos.symbol);
    console.log(`  Orders: ${orders.length}`);
    for (const order of orders) {
      console.log(`    ${order.type} ${order.side}: ${order.origQty} @ ${order.price || order.stopPrice}`);
    }
    console.log('');
  }

  const account = await client.getAccountInfo();
  console.log('=== ACCOUNT INFO ===');
  console.log(`Available: $${parseFloat(account.availableBalance).toFixed(2)}`);
  console.log(`Order Margin: $${parseFloat(account.totalOpenOrderInitialMargin).toFixed(2)}`);

  console.log('\n💡 Now check the Aster DEX UI - what does "Avbl" show?');
  console.log('   If it shows much less than the API available, that confirms');
  console.log('   the UI has a bug with reduceOnly orders.');
}

showPositions().catch(console.error);
