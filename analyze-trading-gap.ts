import { db } from "./server/db";
import { trades, positions } from "@shared/schema";
import { desc, sql, count } from "drizzle-orm";

async function analyzeGap() {
  console.log("=== ANALYZING TRADING GAP ===\n");

  // Get all trades count
  const tradeStats = await db
    .select({ count: count() })
    .from(trades);

  console.log(`Total trades: ${tradeStats[0].count}\n`);

  // Get recent 50 trades with timestamps
  const recentTrades = await db
    .select()
    .from(trades)
    .orderBy(desc(trades.executedAt))
    .limit(50);

  console.log("=== LAST 50 TRADES ===");
  recentTrades.forEach((trade, i) => {
    console.log(`${i + 1}. ${trade.executedAt?.toISOString()} - ${trade.symbol} ${trade.side} ${trade.tradeType} @$${trade.price}`);
  });

  // Check for large gaps between trades (> 1 hour)
  console.log("\n=== CHECKING FOR GAPS > 1 HOUR ===");
  let gapsFound = 0;
  for (let i = 0; i < recentTrades.length - 1; i++) {
    const current = recentTrades[i].executedAt;
    const next = recentTrades[i + 1].executedAt;
    if (current && next) {
      const gapMs = current.getTime() - next.getTime();
      const gapHours = gapMs / (1000 * 60 * 60);
      if (gapHours > 1) {
        console.log(`Gap of ${gapHours.toFixed(2)} hours between:`);
        console.log(`  ${next.toISOString()} - ${recentTrades[i + 1].symbol}`);
        console.log(`  ${current.toISOString()} - ${recentTrades[i].symbol}`);
        gapsFound++;
      }
    }
  }

  if (gapsFound === 0) {
    console.log("No significant gaps found in recent trades.");
  }

  // Check current positions
  console.log("\n=== CURRENT POSITIONS ===");
  const openPositions = await db
    .select()
    .from(positions)
    .where(sql`${positions.status} = 'OPEN'`);

  if (openPositions.length === 0) {
    console.log("No open positions");
  } else {
    openPositions.forEach(pos => {
      console.log(`${pos.symbol} ${pos.side} - Entry: $${pos.entryPrice}, Size: ${pos.currentSize}`);
    });
  }

  // Get hourly trade counts for last 24 hours
  console.log("\n=== HOURLY TRADE COUNTS (LAST 24 HOURS) ===");
  const hourlyStats = await db.execute(sql`
    SELECT
      date_trunc('hour', executed_at) as hour,
      COUNT(*) as trade_count
    FROM trades
    WHERE executed_at > NOW() - INTERVAL '24 hours'
    GROUP BY date_trunc('hour', executed_at)
    ORDER BY hour DESC
  `);

  hourlyStats.rows.forEach((row: any) => {
    console.log(`${new Date(row.hour).toISOString()} - ${row.trade_count} trades`);
  });

  process.exit(0);
}

analyzeGap().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
