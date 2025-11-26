import { Pool, neonConfig } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import { sql } from 'drizzle-orm';
import ws from "ws";

neonConfig.webSocketConstructor = ws;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle({ client: pool });

async function main() {
  // Date range
  const range = await db.execute(sql`SELECT MIN(timestamp) as earliest, MAX(timestamp) as latest FROM income_history WHERE income_type = 'COMMISSION'`);
  console.log('=== COMMISSION DATE RANGE ===');
  console.log('Earliest:', range.rows[0]?.earliest);
  console.log('Latest:', range.rows[0]?.latest);

  // Commission by month
  const byMonth = await db.execute(sql`
    SELECT 
      DATE_TRUNC('month', timestamp) as month,
      SUM(ABS(income::numeric)) as total,
      COUNT(*) as count
    FROM income_history 
    WHERE income_type = 'COMMISSION'
    GROUP BY DATE_TRUNC('month', timestamp)
    ORDER BY month
  `);
  console.log('\n=== COMMISSION BY MONTH ===');
  byMonth.rows.forEach((row: any) => {
    const month = new Date(row.month).toISOString().slice(0, 7);
    console.log(month + ': $' + Number(row.total).toFixed(2) + ' (' + row.count + ' records)');
  });

  await pool.end();
}

main();
