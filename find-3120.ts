import { AsterClient } from './server/aster-client.js';
import { storage } from './server/storage.js';

async function find3120() {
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

  const account = await client.getAccountInfo();

  console.log('\n=== SEARCHING FOR $3,120 IN ACCOUNT DATA ===\n');

  // Check all numeric fields
  const checkValue = (obj: any, path: string = '') => {
    for (const [key, value] of Object.entries(obj)) {
      const currentPath = path ? `${path}.${key}` : key;

      if (typeof value === 'string' && !isNaN(parseFloat(value))) {
        const num = parseFloat(value);
        // Check if close to 3120 (within $50)
        if (Math.abs(num - 3120) < 50) {
          console.log(`🎯 FOUND: ${currentPath} = ${value} (${num.toFixed(2)})`);
        }
      } else if (typeof value === 'number') {
        if (Math.abs(value - 3120) < 50) {
          console.log(`🎯 FOUND: ${currentPath} = ${value}`);
        }
      } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        checkValue(value, currentPath);
      }
    }
  };

  checkValue(account);

  // Let's also calculate various combinations
  const totalMargin = parseFloat(account.totalMarginBalance);
  const posMargin = parseFloat(account.totalPositionInitialMargin);
  const orderMargin = parseFloat(account.totalOpenOrderInitialMargin);
  const available = parseFloat(account.availableBalance);
  const unrealizedPnl = parseFloat(account.totalUnrealizedProfit);
  const wallet = parseFloat(account.totalWalletBalance);

  console.log('\n=== CALCULATED VALUES ===');
  console.log(`Total Margin Balance: ${totalMargin.toFixed(2)}`);
  console.log(`Position Margin: ${posMargin.toFixed(2)}`);
  console.log(`Order Margin: ${orderMargin.toFixed(2)}`);
  console.log(`Available Balance (API): ${available.toFixed(2)}`);
  console.log(`Unrealized PnL: ${unrealizedPnl.toFixed(2)}`);
  console.log(`Wallet Balance: ${wallet.toFixed(2)}`);

  console.log('\n=== TRYING DIFFERENT CALCULATIONS ===');
  console.log(`Margin - Position Margin: ${(totalMargin - posMargin).toFixed(2)}`);
  console.log(`Margin - (2 × Position): ${(totalMargin - 2 * posMargin).toFixed(2)}`);
  console.log(`Available - Position: ${(available - posMargin).toFixed(2)}`);
  console.log(`Wallet - (2 × Position): ${(wallet - 2 * posMargin).toFixed(2)}`);
  console.log(`Wallet - Position - Unrealized: ${(wallet - posMargin + unrealizedPnl).toFixed(2)}`);

  // Check max notional / leverage
  console.log('\n=== CHECKING MAX POSITION SIZE ===');
  const positions = await client.getPositions();
  const openPos = positions.filter(p => Math.abs(parseFloat(p.positionAmt)) > 0);

  for (const pos of openPos) {
    const maxNotional = parseFloat(pos.maxNotional);
    const currentNotional = Math.abs(parseFloat(pos.notional));
    const leverage = parseInt(pos.leverage);

    console.log(`\n${pos.symbol}:`);
    console.log(`  Max Notional: ${maxNotional}`);
    console.log(`  Current Notional: ${currentNotional.toFixed(2)}`);
    console.log(`  Leverage: ${leverage}x`);
    console.log(`  Margin Used: ${(currentNotional / leverage).toFixed(2)}`);
  }
}

find3120().catch(console.error);
