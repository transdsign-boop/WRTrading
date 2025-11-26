import { db } from "./db";
import { incomeHistory, apiCredentials } from "@shared/schema";
import { sql, eq } from "drizzle-orm";

async function checkIncomeByCredential() {
  // Get all credentials
  const creds = await db.select().from(apiCredentials);
  console.log(`Found ${creds.length} credentials:\n`);

  for (const cred of creds) {
    console.log(`\n=== ${cred.name} (${cred.id}) ===`);

    const results = await db
      .select({
        incomeType: incomeHistory.incomeType,
        count: sql<number>`count(*)`,
        totalIncome: sql<number>`sum(cast(income as numeric))`
      })
      .from(incomeHistory)
      .where(eq(incomeHistory.credentialId, cred.id))
      .groupBy(incomeHistory.incomeType);

    if (results.length === 0) {
      console.log("  No income history");
    } else {
      results.forEach(r => {
        console.log(`  ${r.incomeType}: ${r.count} entries, total: $${Number(r.totalIncome).toFixed(2)}`);
      });
    }
  }

  process.exit(0);
}

checkIncomeByCredential().catch(e => {
  console.error(e);
  process.exit(1);
});
