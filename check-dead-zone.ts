import { db } from './server/db';
import { trades } from '@shared/schema';
import { desc, sql } from 'drizzle-orm';

async function checkDeadZone() {
  // Get recent trades
  const recentTrades = await db.select({
    timestamp: trades.timestamp,
    symbol: trades.symbol,
    side: trades.side,
    price: trades.price,
    quantity: trades.quantity
  }).from(trades).orderBy(desc(trades.timestamp)).limit(30);

  console.log('\n=== Recent trades ===');
  recentTrades.forEach(t => {
    const date = new Date(Number(t.timestamp));
    console.log(date.toISOString(), t.symbol, t.side, t.price, 'qty:', t.quantity);
  });

  // Get trade statistics
  const stats = await db.select({
    count: sql<number>`count(*)`,
    minTime: sql<number>`min(timestamp)`,
    maxTime: sql<number>`max(timestamp)`
  }).from(trades);

  console.log('\n=== Trade statistics ===');
  console.log('Total trades:', stats[0].count);
  if (stats[0].minTime && stats[0].maxTime) {
    console.log('First trade:', new Date(Number(stats[0].minTime)).toISOString());
    console.log('Last trade:', new Date(Number(stats[0].maxTime)).toISOString());
  }

  // Check for gaps in trading (look at hourly trade counts)
  const hourlyTrades = await db.select({
    hour: sql<string>`datetime(timestamp/1000, 'unixepoch', 'start of hour')`,
    count: sql<number>`count(*)`
  }).from(trades).groupBy(sql`datetime(timestamp/1000, 'unixepoch', 'start of hour')`).orderBy(desc(sql`datetime(timestamp/1000, 'unixepoch', 'start of hour')`)).limit(48);

  console.log('\n=== Hourly trade count (last 48 hours) ===');
  hourlyTrades.forEach(h => {
    console.log(h.hour, '-', h.count, 'trades');
  });

}

checkDeadZone().then(() => process.exit(0)).catch(err => {
  console.error(err);
  process.exit(1);
});
