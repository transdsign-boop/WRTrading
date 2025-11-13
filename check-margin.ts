import { AsterClient } from './server/aster-client.js';
import { storage } from './server/storage.js';

async function checkMargin() {
  // Get MPI credential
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

  // Get account info
  const account = await client.getAccountInfo();

  console.log('\n=== MPI Account Balance ===');
  console.log('Total Wallet Balance:', account.totalWalletBalance);
  console.log('Total Unrealized PnL:', account.totalUnrealizedProfit);
  console.log('Total Margin Balance:', account.totalMarginBalance);
  console.log('Total Position Initial Margin:', account.totalPositionInitialMargin);
  console.log('Total Open Order Initial Margin:', account.totalOpenOrderInitialMargin);
  console.log('Available Balance:', account.availableBalance);
  console.log('Max Withdraw Amount:', account.maxWithdrawAmount);

  // Get all positions
  const positions = await client.getPositions();
  const openPositions = positions.filter(p => Math.abs(parseFloat(p.positionAmt)) > 0);

  console.log('\n=== Open Positions ===');
  for (const pos of openPositions) {
    console.log(`${pos.symbol}: ${pos.positionAmt} @ ${pos.entryPrice}, Leverage: ${pos.leverage}x`);
    console.log(`  Initial Margin: ${pos.initialMargin}`);
    console.log(`  Unrealized PnL: ${pos.unRealizedProfit}`);
  }

  // Get open orders for each position
  console.log('\n=== Open Orders ===');
  let allOrders: any[] = [];

  for (const pos of openPositions) {
    const orders = await client.getOpenOrders(pos.symbol);
    allOrders = allOrders.concat(orders);
  }

  console.log('Total open orders:', allOrders.length);

  const tpSlOrders = allOrders.filter(o =>
    o.type === 'LIMIT' ||
    o.type === 'STOP_MARKET' ||
    o.type === 'TAKE_PROFIT' ||
    o.type === 'TAKE_PROFIT_MARKET'
  );

  console.log('TP/SL orders:', tpSlOrders.length);

  for (const order of tpSlOrders.slice(0, 10)) {
    console.log(`  ${order.symbol} ${order.side} ${order.type}: ${order.origQty} @ ${order.price || order.stopPrice}`);
    console.log(`    reduceOnly: ${(order as any).reduceOnly}`);
  }

  // Calculate expected available margin
  const totalMargin = parseFloat(account.totalMarginBalance);
  const positionMargin = parseFloat(account.totalPositionInitialMargin);
  const orderMargin = parseFloat(account.totalOpenOrderInitialMargin);

  console.log('\n=== Margin Breakdown ===');
  console.log('Total Margin Balance:', totalMargin.toFixed(2));
  console.log('- Position Margin:', positionMargin.toFixed(2));
  console.log('- Order Margin:', orderMargin.toFixed(2));
  console.log('= Available:', (totalMargin - positionMargin - orderMargin).toFixed(2));
  console.log('Reported Available:', parseFloat(account.availableBalance).toFixed(2));

  console.log('\n=== Issue Analysis ===');
  if (orderMargin > 0) {
    console.log('⚠️  WARNING: Orders are consuming margin!');
    console.log(`   ${orderMargin.toFixed(2)} USDT is locked by ${tpSlOrders.length} TP/SL orders`);
    console.log('   This should be 0 if all orders have reduceOnly=true');
  } else {
    console.log('✅ Orders are NOT consuming margin (as expected with reduceOnly)');
  }
}

checkMargin().catch(console.error);
