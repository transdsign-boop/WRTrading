import { db } from './server/db';
import { sql } from 'drizzle-orm';
import { storage } from './server/storage';

async function checkAsterTradeDetails() {
  // Find MPI credential
  const credentials = await storage.getApiCredentials();
  const mpi = credentials.find(c => c.name === 'MPI' || c.name === 'MPI1');

  if (!mpi) {
    console.log('❌ MPI credential not found');
    return;
  }

  console.log('📋 Checking ASTER trade details for MPI\n');

  // Get the most recent ASTER ENTRY trade
  const tradeResult = await db.execute(sql`
    SELECT
      t.id,
      t.trade_type,
      t.side,
      t.size,
      t.price,
      t.cost_usd,
      t.leverage,
      t.executed_at,
      p.entry_price as position_entry_price,
      p.current_size as position_size,
      p.total_cost_usd as position_total_cost
    FROM trades t
    LEFT JOIN positions p ON t.position_id = p.id
    WHERE t.symbol = 'ASTERUSDT'
    AND t.credential_id = ${mpi.id}
    AND t.trade_type = 'ENTRY'
    ORDER BY t.executed_at DESC
    LIMIT 1
  `);

  if (tradeResult.rows.length === 0) {
    console.log('❌ No ENTRY trades found for ASTER');
    return;
  }

  const trade = tradeResult.rows[0];

  console.log('🔍 Most Recent ENTRY Trade:');
  console.log('  Trade Type:', trade.trade_type);
  console.log('  Side:', trade.side);
  console.log('  Size:', trade.size, 'ASTER');
  console.log('  Price:', trade.price, 'USDT');
  console.log('  Cost (Notional):', trade.cost_usd, 'USDT');
  console.log('  Leverage:', trade.leverage + 'x');
  console.log('  Margin Used:', (parseFloat(trade.cost_usd as string) / (trade.leverage || 1)).toFixed(2), 'USDT');
  console.log('  Executed At:', trade.executed_at);
  console.log('');

  // Get balance at the time (approximate)
  const balanceResult = await db.execute(sql`
    SELECT balance, timestamp
    FROM balance_snapshots
    WHERE credential_id = ${mpi.id}
    AND timestamp <= ${trade.executed_at}
    ORDER BY timestamp DESC
    LIMIT 1
  `);

  if (balanceResult.rows.length > 0) {
    const balance = balanceResult.rows[0].balance;
    console.log('💰 Balance at trade time (approx):');
    console.log('  Total Balance:', balance, 'USDT');
    console.log('');

    const marginUsed = parseFloat(trade.cost_usd as string) / (trade.leverage || 1);
    const percentOfBalance = (marginUsed / parseFloat(balance as string)) * 100;
    console.log('📊 Percentage Calculations:');
    console.log('  Margin as % of balance:', percentOfBalance.toFixed(2) + '%');
    console.log('  Notional as % of balance:', ((parseFloat(trade.cost_usd as string) / parseFloat(balance as string)) * 100).toFixed(2) + '%');
  }

  // Try to find the liquidation event that triggered this trade
  const liquidationResult = await db.execute(sql`
    SELECT
      le.pair,
      le.side,
      le.amount,
      le.price,
      le.timestamp,
      (le.amount::numeric * le.price::numeric) as liquidation_size_usd
    FROM liquidation_events le
    WHERE le.pair = 'ASTERUSDT'
    AND le.timestamp <= ${trade.executed_at}
    AND le.timestamp >= ${trade.executed_at}::timestamp - INTERVAL '5 minutes'
    ORDER BY ABS(EXTRACT(EPOCH FROM (le.timestamp - ${trade.executed_at}::timestamp)))
    LIMIT 5
  `);

  if (liquidationResult.rows.length > 0) {
    console.log('\n🔥 Nearby Liquidation Events:');
    for (const liq of liquidationResult.rows) {
      console.log(`  [${liq.timestamp}] ${liq.side}: ${liq.amount} @ ${liq.price} USDT (${parseFloat(liq.liquidation_size_usd as string).toFixed(2)} USDT)`);
    }

    // Calculate what percentile this liquidation would be
    const liquidationSizeUsd = parseFloat(liquidationResult.rows[0].liquidation_size_usd as string);

    // Get p50 for reference
    const p50Result = await db.execute(sql`
      SELECT
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY (amount::numeric * price::numeric)) as p50
      FROM liquidation_events
      WHERE pair = 'ASTERUSDT'
      AND timestamp >= NOW() - INTERVAL '24 hours'
    `);

    if (p50Result.rows.length > 0 && p50Result.rows[0].p50) {
      const p50 = parseFloat(p50Result.rows[0].p50 as string);
      console.log('\n📈 Liquidation Size Analysis:');
      console.log('  Liquidation Size:', liquidationSizeUsd.toFixed(2), 'USDT');
      console.log('  P50 (24h):', p50.toFixed(2), 'USDT');
      console.log('  Ratio to P50:', (liquidationSizeUsd / p50).toFixed(2) + 'x');

      // Calculate percentile multiplier as the code does
      const percentileEstimate = (liquidationSizeUsd / p50) * 50;
      const percentileMultiplier = Math.max(0.5, Math.min(2, percentileEstimate / 50));
      console.log('  Estimated Percentile:', percentileEstimate.toFixed(1));
      console.log('  Percentile Multiplier:', percentileMultiplier.toFixed(2) + 'x');

      // Now calculate what the position size should have been
      const totalBalance = 7924.08; // Current balance
      const leverage = 3;
      const basePercent = 5;
      const baseSize = (totalBalance * leverage * basePercent) / 100;
      const expectedPositionSize = baseSize * percentileMultiplier;

      console.log('\n🧮 Expected Position Size Calculation:');
      console.log('  Base Size (notional):', baseSize.toFixed(2), 'USDT');
      console.log('  × Percentile Multiplier:', percentileMultiplier.toFixed(2) + 'x');
      console.log('  = Expected Position Size:', expectedPositionSize.toFixed(2), 'USDT');
      console.log('  Expected Margin:', (expectedPositionSize / leverage).toFixed(2), 'USDT');
      console.log('');
      console.log('  Actual Position Size:', trade.cost_usd, 'USDT');
      console.log('  Actual Margin:', (parseFloat(trade.cost_usd as string) / leverage).toFixed(2), 'USDT');
      console.log('  Difference:', (expectedPositionSize - parseFloat(trade.cost_usd as string)).toFixed(2), 'USDT');
    }
  }
}

checkAsterTradeDetails().catch(console.error);
