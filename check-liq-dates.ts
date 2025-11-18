import { db } from './server/db';
import { liquidationEvents } from './shared/schema';
import { sql } from 'drizzle-orm';

async function checkDates() {
  const result = await db.select({
    total: sql<number>`count(*)`,
    oldest: sql<string>`min(timestamp)`,
    latest: sql<string>`max(timestamp)`
  }).from(liquidationEvents);
  
  console.log('Total liquidations:', result[0].total);
  console.log('Oldest:', result[0].oldest);
  console.log('Latest:', result[0].latest);
  
  const oldestDate = new Date(result[0].oldest);
  const latestDate = new Date(result[0].latest);
  const daysDiff = (latestDate.getTime() - oldestDate.getTime()) / (1000 * 60 * 60 * 24);
  console.log('Days spanned:', daysDiff.toFixed(2));
}

checkDates().then(() => process.exit(0)).catch(console.error);
