import { db } from './server/db';
import { sql } from 'drizzle-orm';

async function checkTrades() {
  const result = await db.execute(sql`
    SELECT
      symbol,
      side,
      price,
      size,
      executed_at,
      trade_type,
      aster_order_id
    FROM trades
    WHERE symbol = 'ASTERUSDT'
      AND credential_id = '407cb931-6376-477b-aa39-0a9f63aff0a6'
      AND position_id = '8eac6032-8e95-4e11-8733-960835560c11'
    ORDER BY executed_at ASC
  `);

  console.log('Trades for current ASTERUSDT position:');
  let totalQty = 0;
  let totalCost = 0;

  for (const trade of result.rows) {
    console.log('  ', trade.side, trade.size, '@', trade.price, '- Type:', trade.trade_type, '- Time:', trade.executed_at);
    totalQty += parseFloat(trade.size as string);
    totalCost += parseFloat(trade.size as string) * parseFloat(trade.price as string);
  }

  if (totalQty > 0) {
    const avgEntry = totalCost / totalQty;
    console.log('\nTotals:');
    console.log('  Total Quantity:', totalQty);
    console.log('  Weighted Avg Entry:', avgEntry);
  }
}

checkTrades().catch(console.error);
