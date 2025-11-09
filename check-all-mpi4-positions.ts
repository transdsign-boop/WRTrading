import { db } from './server/db';
import { sql } from 'drizzle-orm';

async function checkAll() {
  const result = await db.execute(sql`
    SELECT symbol, side, status, source, current_size, entry_price, created_at
    FROM positions
    WHERE credential_id = 'e8572b14-356e-4fb5-9ee6-6f4a7c460b73'
    ORDER BY created_at DESC
    LIMIT 10
  `);

  console.log('All MPI4 positions in database:');
  console.log(`Total: ${result.rows.length}\n`);

  for (const row of result.rows) {
    console.log(`${row.symbol} ${row.side}`);
    console.log(`  Status: ${row.status}, Source: ${row.source}`);
    console.log(`  Size: ${row.current_size}, Entry: ${row.entry_price}`);
    console.log(`  Created: ${row.created_at}`);
    console.log('');
  }
}

checkAll().catch(console.error);
