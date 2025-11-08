import { db } from "./server/db";
import { errorLogs } from "@shared/schema";
import { desc } from "drizzle-orm";

async function checkErrors() {
  console.log("=== RECENT ERROR LOGS ===\n");

  const logs = await db
    .select()
    .from(errorLogs)
    .orderBy(desc(errorLogs.timestamp))
    .limit(50);

  for (const log of logs) {
    const time = new Date(log.timestamp).toLocaleString();
    console.log(`[${time}] ${log.component}`);
    console.log(`  Message: ${log.message}`);
    if (log.details) console.log(`  Details: ${log.details}`);
    if (log.symbol) console.log(`  Symbol: ${log.symbol}`);
    console.log();
  }

  console.log(`Total errors: ${logs.length}`);
  process.exit(0);
}

checkErrors().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
