import { db } from "./db";
import { trades } from "@shared/schema";
import { like, and, eq } from "drizzle-orm";

async function findEntryTrade() {
  // Position created at 2025-11-23T16:58:08.440Z
  // Find HYPE trades around that time

  const allHypeTrades = await db
    .select()
    .from(trades)
    .where(like(trades.symbol, "%HYPE%"));

  console.log("All HYPE trades:\n");

  for (const t of allHypeTrades) {
    const execTime = new Date(t.executedAt).toISOString();
    if (execTime.includes("2025-11-23")) {
      console.log(`ID: ${t.id}`);
      console.log(`Position ID: ${t.positionId || "NULL"}`);
      console.log(`Type: ${t.tradeType}, Side: ${t.side}`);
      console.log(`Price: ${t.price}, Size: ${t.size}`);
      console.log(`Cost: $${t.costUsd}`);
      console.log(`Executed: ${execTime}`);
      console.log("---");
    }
  }
}

findEntryTrade()
  .then(() => process.exit(0))
  .catch(e => {
    console.error(e);
    process.exit(1);
  });
