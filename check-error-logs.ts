import { db } from './server/db';
import { sql } from 'drizzle-orm';

async function checkErrors() {
  const credentialId = '407cb931-6376-477b-aa39-0a9f63aff0a6'; // MPI3

  // Check recent error logs
  const result = await db.execute(sql`
    SELECT
      category,
      message,
      details,
      symbol,
      position_id,
      timestamp,
      level
    FROM error_logs
    WHERE (symbol = 'ASTERUSDT' OR category LIKE '%TP%' OR category LIKE '%SL%' OR message LIKE '%TP%' OR message LIKE '%SL%' OR message LIKE '%ASTER%')
    ORDER BY timestamp DESC
    LIMIT 30
  `);

  console.log('Recent errors (ASTERUSDT or TP/SL related):');
  for (const error of result.rows) {
    console.log(`\n[${error.timestamp}] ${error.level} - ${error.category}`);
    console.log(`  Message: ${error.message}`);
    if (error.details) console.log(`  Details: ${error.details}`);
    if (error.symbol) console.log(`  Symbol: ${error.symbol}`);
  }
}

checkErrors().catch(console.error);
