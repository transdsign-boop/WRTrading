import { db } from "./db";
import { apiCredentials, trades, assetStrategyConfig } from "@shared/schema";
import { desc, eq } from "drizzle-orm";

async function checkMpiTrades() {
  // Find MPI credential
  const mpiCred = await db.select()
    .from(apiCredentials)
    .where(eq(apiCredentials.name, "MPI"))
    .limit(1);

  if (mpiCred.length === 0) {
    console.log("❌ No credential found with name 'MPI'");
    console.log("\n=== Available Credentials ===");
    const allCreds = await db.select().from(apiCredentials);
    for (const cred of allCreds) {
      console.log(`- ${cred.name} (ID: ${cred.id}, Active: ${cred.isActive})`);
    }
    process.exit(1);
  }

  const credentialId = mpiCred[0].id;
  console.log(`Found MPI credential: ${credentialId}`);
  console.log(`Active: ${mpiCred[0].isActive}\n`);

  // Get strategy config for MPI
  console.log("=== MPI Strategy Configs ===");
  const configs = await db.select()
    .from(assetStrategyConfig)
    .where(eq(assetStrategyConfig.credentialId, credentialId));

  console.log(`Total strategies: ${configs.length}`);
  const enabledConfigs = configs.filter(c => c.enabled);
  console.log(`Enabled strategies: ${enabledConfigs.length}\n`);

  for (const config of enabledConfigs.slice(0, 5)) {
    console.log(`${config.symbol}: basePositionSizePercent=${config.basePositionSizePercent}%, leverage=${config.leverage}x`);
  }

  // Get latest trades for MPI
  console.log("\n=== Latest 10 MPI Trades ===\n");
  const mpiTrades = await db.select()
    .from(trades)
    .where(eq(trades.credentialId, credentialId))
    .orderBy(desc(trades.executedAt))
    .limit(10);

  if (mpiTrades.length === 0) {
    console.log("No trades found for MPI credential");
  }

  for (const trade of mpiTrades) {
    console.log(`${trade.executedAt?.toISOString()} - ${trade.tradeType}`);
    console.log(`  ${trade.symbol} ${trade.side}`);
    console.log(`  Size: ${trade.size}`);
    console.log(`  Cost: $${trade.costUsd}`);
    console.log(`  Leverage: ${trade.leverage}x`);
    console.log(`  Price: $${trade.price}`);
    console.log("");
  }

  process.exit(0);
}

checkMpiTrades().catch(console.error);
