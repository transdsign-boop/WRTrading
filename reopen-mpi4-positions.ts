import { db } from './server/db';
import { sql } from 'drizzle-orm';

async function reopenPositions() {
  console.log('🔄 Reopening MPI4 positions...\n');

  const result = await db.execute(sql`
    UPDATE positions
    SET status = 'OPEN'
    WHERE credential_id = 'e8572b14-356e-4fb5-9ee6-6f4a7c460b73'
      AND symbol IN ('ETHUSDT', 'BTCUSDT', 'XRPUSDT')
      AND status = 'CLOSED'
    RETURNING symbol, side, status
  `);

  console.log('Updated positions to OPEN:');
  for (const row of result.rows) {
    console.log(`  ✅ ${row.symbol} ${row.side} -> ${row.status}`);
  }

  console.log('\n✅ Done!');
}

reopenPositions().catch(console.error);
