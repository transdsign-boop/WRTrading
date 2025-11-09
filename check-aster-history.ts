import { db } from './server/db';
import { sql } from 'drizzle-orm';

async function checkHistory() {
  const symbol = 'ASTERUSDT';
  const credentialId = '407cb931-6376-477b-aa39-0a9f63aff0a6'; // MPI3

  // Check position history
  const result = await db.execute(sql`
    SELECT
      id,
      symbol,
      side,
      entry_price,
      take_profit_price,
      stop_loss_price,
      current_size,
      take_profit_order_id,
      stop_loss_order_id,
      created_at,
      updated_at,
      source,
      status
    FROM positions
    WHERE symbol = ${symbol}
      AND credential_id = ${credentialId}
    ORDER BY created_at DESC
    LIMIT 5
  `);

  console.log('Position History for ASTERUSDT on MPI3:\n');
  for (const row of result.rows) {
    console.log('Position:', row.id);
    console.log('  Status:', row.status);
    console.log('  Entry Price:', row.entry_price);
    console.log('  TP Price:', row.take_profit_price);
    console.log('  SL Price:', row.stop_loss_price);
    console.log('  Size:', row.current_size);
    console.log('  TP Order ID:', row.take_profit_order_id);
    console.log('  SL Order ID:', row.stop_loss_order_id);
    console.log('  Source:', row.source);
    console.log('  Created:', row.created_at);
    console.log('  Updated:', row.updated_at);
    console.log('');
  }

  // Check trades
  const tradesResult = await db.execute(sql`
    SELECT
      symbol,
      side,
      entry_price,
      quantity,
      entry_time,
      order_type,
      dca_level
    FROM trades
    WHERE symbol = ${symbol}
      AND credential_id = ${credentialId}
    ORDER BY entry_time DESC
    LIMIT 10
  `);

  console.log('\nRecent Trades for ASTERUSDT on MPI3:');
  for (const trade of tradesResult.rows) {
    console.log('  Trade:', trade.side, trade.quantity, '@', trade.entry_price, '- DCA Level:', trade.dca_level, '- Type:', trade.order_type, '- Time:', trade.entry_time);
  }
}

checkHistory().catch(console.error);
