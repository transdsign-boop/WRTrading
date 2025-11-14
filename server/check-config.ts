import { db } from "./db";
import { assetStrategyConfig, trades } from "@shared/schema";
import { desc } from "drizzle-orm";

async function checkConfigs() {
  console.log("=== Current Strategy Configs ===");
  const configs = await db.select().from(assetStrategyConfig);

  for (const config of configs) {
    console.log(`${config.symbol}: basePositionSizePercent=${config.basePositionSizePercent}%, enabled=${config.enabled}, updated=${config.updatedAt}`);
  }

  console.log("\n=== Latest 5 Trades ===");
  const latestTrades = await db.select().from(trades).orderBy(desc(trades.executedAt)).limit(5);

  for (const trade of latestTrades) {
    console.log(`${trade.executedAt?.toISOString()}: ${trade.symbol} ${trade.side} size=${trade.size}, cost=$${trade.costUsd}, type=${trade.tradeType}`);
  }

  process.exit(0);
}

checkConfigs().catch(console.error);
