import { db } from './server/db';
import { sql } from 'drizzle-orm';

async function checkErrors() {
  // Check for MPI4-related errors
  const result = await db.execute(sql`
    SELECT
      category,
      message,
      details,
      timestamp,
      level
    FROM error_logs
    WHERE timestamp > NOW() - INTERVAL '24 hours'
    ORDER BY timestamp DESC
    LIMIT 50
  `);

  console.log('Recent errors/warnings (last 24h):\n');
  const mpi4Errors = [];
  const engineErrors = [];

  for (const error of result.rows) {
    const msg = String(error.message || '');
    const details = String(error.details || '');
    const category = String(error.category || '');

    if (msg.includes('MPI4') || details.includes('MPI4') ||
        msg.includes('e8572b14-356e-4fb5-9ee6-6f4a7c460b73')) {
      mpi4Errors.push(error);
    }

    if (category.includes('ENGINE') || msg.includes('engine') || msg.includes('initialize')) {
      engineErrors.push(error);
    }
  }

  if (mpi4Errors.length > 0) {
    console.log('🔴 MPI4-specific errors:');
    for (const error of mpi4Errors) {
      console.log(`  [${error.timestamp}] ${error.level} - ${error.category}`);
      console.log(`    ${error.message}`);
      if (error.details) console.log(`    Details: ${error.details}`);
      console.log('');
    }
  }

  if (engineErrors.length > 0) {
    console.log('\n⚙️  Engine-related logs:');
    for (const error of engineErrors) {
      console.log(`  [${error.timestamp}] ${error.level} - ${error.category}`);
      console.log(`    ${error.message}`);
      if (error.details) console.log(`    Details: ${error.details}`);
      console.log('');
    }
  }

  if (mpi4Errors.length === 0 && engineErrors.length === 0) {
    console.log('✅ No MPI4 or engine errors found in the last 24 hours');
  }
}

checkErrors().catch(console.error);
