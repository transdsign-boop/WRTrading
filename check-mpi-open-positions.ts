import { storage } from './server/storage';
import { AsterClient } from './server/aster-client';

async function checkMPIOpenPositions() {
  // Find MPI credential
  const credentials = await storage.getApiCredentials();
  const mpi = credentials.find(c => c.name === 'MPI' || c.name === 'MPI1');

  if (!mpi) {
    console.log('❌ MPI credential not found');
    return;
  }

  console.log('📋 MPI Account Open Positions\n');

  // Get open positions from database
  const dbPositions = await storage.getOpenPositions(mpi.id);
  console.log('📊 Database Positions:', dbPositions.length);
  console.log('');

  let totalMarginUsed = 0;
  for (const pos of dbPositions) {
    const marginUsed = parseFloat(pos.totalCostUsd) / (pos.leverage || 1);
    totalMarginUsed += marginUsed;
    console.log(`  ${pos.symbol} ${pos.side}:`);
    console.log(`    Size: ${pos.currentSize}`);
    console.log(`    Entry: ${pos.entryPrice}`);
    console.log(`    Total Cost (notional): ${pos.totalCostUsd} USDT`);
    console.log(`    Leverage: ${pos.leverage}x`);
    console.log(`    Margin Used: ${marginUsed.toFixed(2)} USDT`);
    console.log(`    Unrealized PnL: ${pos.unrealizedPnl}`);
    console.log('');
  }

  console.log(`💰 Total Margin Used: ${totalMarginUsed.toFixed(2)} USDT\n`);

  // Get account info
  try {
    const client = new AsterClient({
      apiKey: mpi.apiKey,
      apiSecret: mpi.apiSecret,
    });

    const account = await client.getAccountInfo();
    console.log('💼 Account Summary:');
    console.log('  Total Margin Balance:', account.totalMarginBalance, 'USDT');
    console.log('  Available Balance:', account.availableBalance, 'USDT');
    console.log('  Margin Used (DB calc):', totalMarginUsed.toFixed(2), 'USDT');
    console.log('  Margin Used (implied):', (parseFloat(account.totalMarginBalance) - parseFloat(account.availableBalance)).toFixed(2), 'USDT');
    console.log('  Unrealized PnL:', account.totalUnrealizedProfit, 'USDT');
    console.log('');

    // Check exchange positions
    const exchangePositions = await client.getPositions(false);
    const openExchangePositions = exchangePositions.filter(p => parseFloat(p.positionAmt) !== 0);
    console.log('📈 Exchange Positions:', openExchangePositions.length);
    for (const pos of openExchangePositions) {
      console.log(`  ${pos.symbol}: ${pos.positionAmt} @ ${pos.entryPrice} (PnL: ${pos.unRealizedProfit})`);
    }

    // Calculate percentage allocation
    const totalBalance = parseFloat(account.totalMarginBalance);
    const percentUsed = (totalMarginUsed / totalBalance) * 100;
    console.log('');
    console.log('📊 Capital Allocation:');
    console.log(`  ${percentUsed.toFixed(2)}% of total balance is used in margin`);
    console.log(`  ${(100 - percentUsed).toFixed(2)}% is available`);

  } catch (error: any) {
    console.log('❌ Error:', error.message);
  }
}

checkMPIOpenPositions().catch(console.error);
