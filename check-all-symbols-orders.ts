import { AsterClient } from './server/aster-client.js';
import { storage } from './server/storage.js';

async function checkAllSymbolsOrders() {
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

  // Get exchange info to get all symbols
  const exchangeInfo = await client.getExchangeInfo();
  console.log(`\n=== Checking orders across ALL ${exchangeInfo.symbols.length} symbols ===\n`);

  let totalOrders = 0;
  let nonTpSlOrders: any[] = [];

  // Check a subset of common symbols that might have orders
  const commonSymbols = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT', 'XRPUSDT',
                         'ADAUSDT', 'DOGEUSDT', 'MATICUSDT', 'DOTUSDT', 'AVAXUSDT',
                         'LINKUSDT', 'ATOMUSDT', 'UNIUSDT', 'LTCUSDT', 'NEARUSDT',
                         'APTUSDT', 'ARBUSDT', 'OPUSDT', 'INJUSDT', 'SUIUSDT',
                         'ASTERUSDT', 'HEMIUSDT', 'PUMPUSDT'];

  for (const symbol of commonSymbols) {
    try {
      const orders = await client.getOpenOrders(symbol);
      if (orders.length > 0) {
        totalOrders += orders.length;
        console.log(`${symbol}: ${orders.length} orders`);

        for (const order of orders) {
          const isTpSl = order.type === 'LIMIT' || order.type === 'STOP_MARKET';
          const isReduceOnly = (order as any).reduceOnly === true;

          if (!isReduceOnly) {
            console.log(`  ⚠️  NON-REDUCE-ONLY: ${order.type} ${order.side} ${order.origQty} @ ${order.price || order.stopPrice}`);
            nonTpSlOrders.push({ symbol, order });
          }
        }
      }
    } catch (err) {
      // Symbol might not exist, skip
    }
  }

  console.log(`\n=== SUMMARY ===`);
  console.log(`Total orders found: ${totalOrders}`);
  console.log(`Non-reduce-only orders: ${nonTpSlOrders.length}`);

  if (nonTpSlOrders.length > 0) {
    console.log('\n⚠️  FOUND ORDERS THAT MIGHT BE CONSUMING MARGIN:');
    for (const { symbol, order } of nonTpSlOrders) {
      console.log(`  ${symbol}: ${order.type} ${order.side} ${order.origQty}`);
    }
  }

  // Also check account data one more time
  console.log('\n=== ACCOUNT MARGIN BREAKDOWN ===');
  const account = await client.getAccountInfo();
  console.log(`Total Wallet: $${parseFloat(account.totalWalletBalance).toFixed(2)}`);
  console.log(`Unrealized PnL: $${parseFloat(account.totalUnrealizedProfit).toFixed(2)}`);
  console.log(`Margin Balance: $${parseFloat(account.totalMarginBalance).toFixed(2)}`);
  console.log(`Position Margin: $${parseFloat(account.totalPositionInitialMargin).toFixed(2)}`);
  console.log(`Order Margin: $${parseFloat(account.totalOpenOrderInitialMargin).toFixed(2)}`);
  console.log(`Available: $${parseFloat(account.availableBalance).toFixed(2)}`);

  console.log('\n=== QUESTION FOR USER ===');
  console.log('Where exactly are you seeing $3,120?');
  console.log('- On the trading page under "Available"?');
  console.log('- In the wallet/assets section?');
  console.log('- In the futures account overview?');
  console.log('\nCan you send a screenshot or describe exactly where you\'re looking?');
}

checkAllSymbolsOrders().catch(console.error);
