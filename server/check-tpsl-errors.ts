import { db } from "./db";
import { errorLogs, positions, apiCredentials } from "@shared/schema";
import { desc, eq, and, like } from "drizzle-orm";

async function checkTpSlErrors() {
  console.log("=== Recent TP/SL Errors ===\n");

  // Get recent errors for PUMPUSDT and HEMIUSDT
  const errors = await db.select()
    .from(errorLogs)
    .where(and(
      eq(errorLogs.category, "POSITION_MONITOR"),
      like(errorLogs.message, "%TP/SL%")
    ))
    .orderBy(desc(errorLogs.timestamp))
    .limit(10);

  for (const error of errors) {
    console.log(`${error.timestamp?.toISOString()} - ${error.symbol}`);
    console.log(`  Message: ${error.message}`);
    console.log(`  Details: ${error.details}`);

    if (error.credentialId) {
      const cred = await db.select()
        .from(apiCredentials)
        .where(eq(apiCredentials.id, error.credentialId))
        .limit(1);
      console.log(`  Account: ${cred[0]?.name || 'Unknown'} (${error.credentialId})`);
    }
    console.log("");
  }

  console.log("\n=== Current PUMPUSDT Positions ===\n");
  const pumpPositions = await db.select()
    .from(positions)
    .where(and(
      eq(positions.symbol, "PUMPUSDT"),
      eq(positions.status, "OPEN")
    ));

  for (const pos of pumpPositions) {
    const cred = await db.select()
      .from(apiCredentials)
      .where(eq(apiCredentials.id, pos.credentialId))
      .limit(1);

    console.log(`Account: ${cred[0]?.name}`);
    console.log(`  Side: ${pos.side}, Size: ${pos.currentSize}`);
    console.log(`  Entry: $${pos.entryPrice}, Current: $${pos.currentPrice}`);
    console.log(`  TP Order ID: ${pos.takeProfitOrderId || 'None'}`);
    console.log(`  SL Order ID: ${pos.stopLossOrderId || 'None'}`);
    console.log(`  Updated: ${pos.updatedAt}`);
    console.log("");
  }

  console.log("\n=== Current HEMIUSDT Positions ===\n");
  const hemiPositions = await db.select()
    .from(positions)
    .where(and(
      eq(positions.symbol, "HEMIUSDT"),
      eq(positions.status, "OPEN")
    ));

  for (const pos of hemiPositions) {
    const cred = await db.select()
      .from(apiCredentials)
      .where(eq(apiCredentials.id, pos.credentialId))
      .limit(1);

    console.log(`Account: ${cred[0]?.name}`);
    console.log(`  Side: ${pos.side}, Size: ${pos.currentSize}`);
    console.log(`  Entry: $${pos.entryPrice}, Current: $${pos.currentPrice}`);
    console.log(`  TP Order ID: ${pos.takeProfitOrderId || 'None'}`);
    console.log(`  SL Order ID: ${pos.stopLossOrderId || 'None'}`);
    console.log(`  Updated: ${pos.updatedAt}`);
    console.log("");
  }

  process.exit(0);
}

checkTpSlErrors().catch(console.error);
