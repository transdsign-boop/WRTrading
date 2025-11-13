import { AsterClient } from './server/aster-client.js';
import { storage } from './server/storage.js';

async function testReduceOnly() {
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

  console.log('\n=== TESTING REDUCE-ONLY IMPACT ===\n');

  // Get current available balance
  let account = await client.getAccountInfo();
  console.log(`BEFORE: Available = $${parseFloat(account.availableBalance).toFixed(2)}`);
  console.log(`BEFORE: Order Margin = $${parseFloat(account.totalOpenOrderInitialMargin).toFixed(2)}`);

  // Get ASTERUSDT position (smallest one)
  const positions = await client.getPositions();
  const asterPos = positions.find(p => p.symbol === 'ASTERUSDT' && Math.abs(parseFloat(p.positionAmt)) > 0);

  if (!asterPos) {
    console.log('No ASTER position found');
    return;
  }

  console.log(`\nASTERUSDT Position: ${asterPos.positionAmt} @ ${asterPos.entryPrice}`);

  // Get current orders
  const orders = await client.getOpenOrders('ASTERUSDT');
  console.log(`Current ASTERUSDT orders: ${orders.length}`);

  if (orders.length === 0) {
    console.log('No orders to test with!');
    return;
  }

  // Cancel all ASTERUSDT orders
  console.log('\n--- Canceling ASTERUSDT TP/SL orders ---');
  for (const order of orders) {
    await client.cancelOrder({ symbol: 'ASTERUSDT', orderId: order.orderId });
    console.log(`Canceled order ${order.orderId}`);
  }

  // Check available now
  await new Promise(resolve => setTimeout(resolve, 2000)); // Wait 2 seconds for exchange to update
  account = await client.getAccountInfo();
  console.log(`\nAFTER CANCEL: Available = $${parseFloat(account.availableBalance).toFixed(2)}`);
  console.log(`AFTER CANCEL: Order Margin = $${parseFloat(account.totalOpenOrderInitialMargin).toFixed(2)}`);

  const availableAfterCancel = parseFloat(account.availableBalance);

  // Now place TP/SL orders back WITH reduceOnly
  console.log('\n--- Placing TP/SL orders back WITH reduceOnly=true ---');

  const posAmt = Math.abs(parseFloat(asterPos.positionAmt));
  const entryPrice = parseFloat(asterPos.entryPrice);
  const isShort = parseFloat(asterPos.positionAmt) < 0;

  // Calculate TP/SL prices (0.2% TP, 200% SL as per strategy)
  const tpPrice = isShort
    ? entryPrice * 0.998  // 0.2% profit for SHORT
    : entryPrice * 1.002; // 0.2% profit for LONG

  const slPrice = isShort
    ? entryPrice * 3.0    // 200% loss for SHORT
    : entryPrice * 0.33;  // 200% loss for LONG

  const closeSide = isShort ? 'BUY' : 'SELL';
  const posSide = isShort ? 'SHORT' : 'LONG';

  // Place TP order with reduceOnly
  const tpOrder = await client.placeOrder({
    symbol: 'ASTERUSDT',
    side: closeSide,
    type: 'LIMIT',
    quantity: posAmt.toFixed(2),
    price: tpPrice.toFixed(5),
    timeInForce: 'GTC',
    positionSide: posSide,
    reduceOnly: true
  });
  console.log(`TP order placed: ${tpOrder.orderId}`);

  // Place SL order with reduceOnly
  const slOrder = await client.placeOrder({
    symbol: 'ASTERUSDT',
    side: closeSide,
    type: 'STOP_MARKET',
    quantity: posAmt.toFixed(2),
    stopPrice: slPrice.toFixed(5),
    timeInForce: 'GTC',
    positionSide: posSide,
    reduceOnly: true
  });
  console.log(`SL order placed: ${slOrder.orderId}`);

  // Check available again
  await new Promise(resolve => setTimeout(resolve, 2000));
  account = await client.getAccountInfo();
  console.log(`\nAFTER REPLACE: Available = $${parseFloat(account.availableBalance).toFixed(2)}`);
  console.log(`AFTER REPLACE: Order Margin = $${parseFloat(account.totalOpenOrderInitialMargin).toFixed(2)}`);

  const availableAfterReplace = parseFloat(account.availableBalance);
  const difference = availableAfterCancel - availableAfterReplace;

  console.log('\n=== RESULT ===');
  if (Math.abs(difference) < 1) {
    console.log('✅ reduceOnly=true is working correctly! No margin impact.');
  } else {
    console.log(`⚠️  WARNING: Available margin changed by $${difference.toFixed(2)}`);
    console.log('This suggests reduceOnly might not be working as expected!');
  }

  console.log('\n⚠️  IMPORTANT: Now check the Aster DEX UI "Avbl" field!');
  console.log('   Does it show the correct available balance?');
}

testReduceOnly().catch(console.error);
