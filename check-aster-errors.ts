import { db } from './server/db';
import { sql } from 'drizzle-orm';
import { storage } from './server/storage';

async function checkAsterErrors() {
  // Find MPI credential
  const credentials = await storage.getApiCredentials();
  const mpi = credentials.find(c => c.name === 'MPI' || c.name === 'MPI1');

  if (!mpi) {
    console.log('❌ MPI credential not found');
    return;
  }

  console.log('📋 Checking errors around ASTER trade time\n');

  // Check error logs around the trade time
  const errorResult = await db.execute(sql`
    SELECT
      level,
      category,
      message,
      details,
      symbol,
      timestamp
    FROM error_logs
    WHERE timestamp >= '2025-11-14 23:20:00'
    AND timestamp <= '2025-11-14 23:30:00'
    AND (symbol = 'ASTERUSDT' OR symbol IS NULL)
    ORDER BY timestamp ASC
  `);

  if (errorResult.rows.length > 0) {
    console.log('⚠️  Errors around trade time (23:23:42):');
    for (const error of errorResult.rows) {
      console.log(`\n[${error.timestamp}] ${error.level} - ${error.category}`);
      console.log(`  Message: ${error.message}`);
      if (error.details) {
        console.log(`  Details: ${error.details}`);
      }
    }
  } else {
    console.log('✅ No errors found around trade time');
  }

  // Check all ASTER trades around that time
  console.log('\n\n📜 All ASTER trades around that time:');
  const tradeResult = await db.execute(sql`
    SELECT
      trade_type,
      side,
      size,
      price,
      cost_usd,
      leverage,
      status,
      error_message,
      executed_at
    FROM trades
    WHERE symbol = 'ASTERUSDT'
    AND credential_id = ${mpi.id}
    AND executed_at >= '2025-11-14 23:20:00'
    AND executed_at <= '2025-11-14 23:30:00'
    ORDER BY executed_at ASC
  `);

  if (tradeResult.rows.length > 0) {
    for (const trade of tradeResult.rows) {
      console.log(`\n[${trade.executed_at}] ${trade.trade_type} ${trade.side}`);
      console.log(`  Size: ${trade.size} ASTER @ ${trade.price} USDT`);
      console.log(`  Cost: ${trade.cost_usd} USDT`);
      console.log(`  Leverage: ${trade.leverage}x`);
      console.log(`  Status: ${trade.status}`);
      if (trade.error_message) {
        console.log(`  Error: ${trade.error_message}`);
      }
    }
  }
}

checkAsterErrors().catch(console.error);
