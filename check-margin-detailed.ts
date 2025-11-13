import { AsterClient } from './server/aster-client.js';
import { storage } from './server/storage.js';

async function checkMarginDetailed() {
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

  // Get raw account info
  const account = await client.getAccountInfo();

  console.log('\n=== RAW ACCOUNT DATA ===');
  console.log(JSON.stringify(account, null, 2));

  // Get all positions including BOTH sides
  const positions = await client.getPositions();

  console.log('\n=== ALL POSITIONS (including zero) ===');
  for (const pos of positions) {
    const amt = parseFloat(pos.positionAmt);
    if (amt !== 0 || pos.notional !== '0') {
      console.log(`${pos.symbol} ${pos.positionSide}: ${pos.positionAmt} @ ${pos.entryPrice}`);
      console.log(`  Notional: ${pos.notional}`);
      console.log(`  Initial Margin: ${pos.initialMargin}`);
      console.log(`  Maint Margin: ${pos.maintMargin}`);
      console.log(`  Unrealized PnL: ${pos.unRealizedProfit}`);
      console.log(`  Leverage: ${pos.leverage}`);
      console.log(`  Isolated: ${pos.isolated}`);
      console.log('');
    }
  }

  // Calculate discrepancy
  const apiAvailable = parseFloat(account.availableBalance);
  const userSees = 3120;
  const difference = apiAvailable - userSees;

  console.log('\n=== DISCREPANCY ANALYSIS ===');
  console.log(`API Reports Available: $${apiAvailable.toFixed(2)}`);
  console.log(`User Sees on Exchange: $${userSees.toFixed(2)}`);
  console.log(`Difference: $${difference.toFixed(2)}`);
  console.log(`Position Margin: $${parseFloat(account.totalPositionInitialMargin).toFixed(2)}`);

  if (Math.abs(difference - parseFloat(account.totalPositionInitialMargin)) < 10) {
    console.log('\n⚠️  LIKELY ISSUE: The difference (~$2,900) matches position margin!');
    console.log('   Exchange UI might be showing "available for new positions"');
    console.log('   which subtracts position margin from available balance.');
    console.log('   API shows "available balance" which is for withdrawals/transfers.');
  }
}

checkMarginDetailed().catch(console.error);
