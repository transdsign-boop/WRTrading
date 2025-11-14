import { db } from "./db";
import { assetStrategyConfig, trades, positions } from "@shared/schema";
import { desc, eq } from "drizzle-orm";

async function checkTradeDetails() {
  console.log("=== Latest 5 Trades with Credential Info ===\n");
  const latestTrades = await db.select().from(trades).orderBy(desc(trades.executedAt)).limit(5);

  for (const trade of latestTrades) {
    console.log(`Trade: ${trade.executedAt?.toISOString()}`);
    console.log(`  Symbol: ${trade.symbol}, Side: ${trade.side}, Type: ${trade.tradeType}`);
    console.log(`  Size: ${trade.size}, Cost: $${trade.costUsd}, Leverage: ${trade.leverage}x`);
    console.log(`  Credential ID: ${trade.credentialId}`);

    // Get the strategy config for this credential and symbol
    const config = await db.select()
      .from(assetStrategyConfig)
      .where(eq(assetStrategyConfig.credentialId, trade.credentialId))
      .limit(1);

    if (config.length > 0) {
      const c = config[0];
      console.log(`  Strategy Config: basePositionSizePercent=${c.basePositionSizePercent}%, updated=${c.updatedAt}`);
    }

    console.log("");
  }

  process.exit(0);
}

checkTradeDetails().catch(console.error);
