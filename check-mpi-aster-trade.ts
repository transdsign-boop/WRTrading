import { storage } from './server/storage';
import { AsterClient } from './server/aster-client';
import { db } from './server/db';
import { sql } from 'drizzle-orm';

async function checkMPIAsterTrade() {
  // Find MPI credential
  const credentials = await storage.getApiCredentials();
  const mpi = credentials.find(c => c.name === 'MPI' || c.name === 'MPI1');

  if (!mpi) {
    console.log('❌ MPI credential not found');
    console.log('\nAvailable credentials:');
    for (const cred of credentials) {
      console.log(`  - ${cred.name} (${cred.id})`);
    }
    return;
  }

  console.log('📋 MPI Account:', mpi.name);
  console.log('');

  try {
    const client = new AsterClient({
      apiKey: mpi.apiKey,
      apiSecret: mpi.apiSecret,
    });

    const account = await client.getAccountInfo();
    console.log('💰 Account Balance:');
    console.log('  Total Margin Balance:', account.totalMarginBalance, 'USDT');
    console.log('  Available Balance:', account.availableBalance, 'USDT');
    console.log('  Unrealized PnL:', account.totalUnrealizedProfit, 'USDT');
    console.log('');

    // Trade size
    const tradeSize = 67.66;
    const tradeValueUSDT = tradeSize; // Assuming the value is in USDT equivalent

    // Get current ASTER price to calculate trade value
    const positions = await client.getPositions(false);
    const asterPosition = positions.find(p => p.symbol === 'ASTERUSDT');

    if (asterPosition && asterPosition.markPrice) {
      const asterPrice = parseFloat(asterPosition.markPrice);
      const tradeValueInUSDT = tradeSize * asterPrice;

      console.log('📊 ASTER Trade Analysis:');
      console.log('  Trade Size:', tradeSize, 'ASTER');
      console.log('  Current ASTER Price:', asterPrice.toFixed(4), 'USDT');
      console.log('  Trade Value:', tradeValueInUSDT.toFixed(2), 'USDT');
      console.log('');
      console.log('📈 Percentage of Balance:');
      console.log('  % of Total Margin Balance:', ((tradeValueInUSDT / parseFloat(account.totalMarginBalance)) * 100).toFixed(2) + '%');
      console.log('  % of Available Balance:', ((tradeValueInUSDT / parseFloat(account.availableBalance)) * 100).toFixed(2) + '%');
    } else {
      // Try to get ASTER price from recent trades
      const result = await db.execute(sql`
        SELECT price
        FROM trades
        WHERE symbol = 'ASTERUSDT'
        AND credential_id = ${mpi.id}
        ORDER BY executed_at DESC
        LIMIT 1
      `);

      if (result.rows.length > 0) {
        const asterPrice = parseFloat(result.rows[0].price as string);
        const tradeValueInUSDT = tradeSize * asterPrice;

        console.log('📊 ASTER Trade Analysis:');
        console.log('  Trade Size:', tradeSize, 'ASTER');
        console.log('  Last Known ASTER Price:', asterPrice.toFixed(4), 'USDT');
        console.log('  Trade Value:', tradeValueInUSDT.toFixed(2), 'USDT');
        console.log('');
        console.log('📈 Percentage of Balance:');
        console.log('  % of Total Margin Balance:', ((tradeValueInUSDT / parseFloat(account.totalMarginBalance)) * 100).toFixed(2) + '%');
        console.log('  % of Available Balance:', ((tradeValueInUSDT / parseFloat(account.availableBalance)) * 100).toFixed(2) + '%');
      } else {
        console.log('❌ Could not find ASTER price');
      }
    }

    // Show recent ASTER trades
    const tradeResult = await db.execute(sql`
      SELECT
        trade_type,
        side,
        size,
        price,
        cost_usd,
        executed_at
      FROM trades
      WHERE symbol = 'ASTERUSDT'
      AND credential_id = ${mpi.id}
      ORDER BY executed_at DESC
      LIMIT 5
    `);

    if (tradeResult.rows.length > 0) {
      console.log('\n📜 Recent ASTER Trades:');
      for (const trade of tradeResult.rows) {
        console.log(`  [${trade.executed_at}] ${trade.trade_type} ${trade.side}: ${trade.size} ASTER @ ${trade.price} USDT (${trade.cost_usd} USDT)`);
      }
    }

  } catch (error: any) {
    console.log('❌ Error:', error.message);
  }
}

checkMPIAsterTrade().catch(console.error);
