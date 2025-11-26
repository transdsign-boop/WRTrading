import { Pool, neonConfig } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import { sql } from 'drizzle-orm';
import ws from "ws";

neonConfig.webSocketConstructor = ws;

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle({ client: pool });

async function main() {
  const liqCount = await db.execute(sql`SELECT COUNT(*) as count FROM liquidation_events`);
  console.log('Total liquidations:', liqCount.rows[0]?.count);

  const cacheCount = await db.execute(sql`SELECT COUNT(*) as count FROM momentum_analysis_cache`);
  console.log('Cached analyses:', cacheCount.rows[0]?.count);

  const cacheBySymbol = await db.execute(sql`SELECT symbol, COUNT(*) as count FROM momentum_analysis_cache GROUP BY symbol ORDER BY count DESC LIMIT 10`);
  console.log('\nTop 10 cached by symbol:');
  cacheBySymbol.rows.forEach((row: any) => console.log(`  ${row.symbol}: ${row.count}`));

  await pool.end();
}

main();
