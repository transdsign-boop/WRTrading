import { db } from "./db";
import { incomeHistory } from "@shared/schema";
import { eq, and, desc } from "drizzle-orm";

async function checkRealizedPnlSamples() {
  // Get sample REALIZED_PNL entries
  const samples = await db
    .select()
    .from(incomeHistory)
    .where(eq(incomeHistory.incomeType, "REALIZED_PNL"))
    .orderBy(desc(incomeHistory.timestamp))
    .limit(20);

  console.log("Recent REALIZED_PNL entries:\n");
  samples.forEach(s => {
    console.log(`${s.timestamp.toISOString()} | ${s.symbol} | $${Number(s.income).toFixed(4)} | info: ${s.info} | tradeId: ${s.tradeId}`);
  });

  process.exit(0);
}

checkRealizedPnlSamples().catch(e => {
  console.error(e);
  process.exit(1);
});
