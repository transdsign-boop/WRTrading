import { db } from "./db";
import { incomeHistory } from "@shared/schema";
import { sql, eq } from "drizzle-orm";

async function checkDuplicates() {
  // Count total vs unique tranIds for REALIZED_PNL
  const totalCount = await db
    .select({ count: sql<number>`count(*)` })
    .from(incomeHistory)
    .where(eq(incomeHistory.incomeType, "REALIZED_PNL"));

  const uniqueCount = await db
    .select({ count: sql<number>`count(distinct "tran_id")` })
    .from(incomeHistory)
    .where(eq(incomeHistory.incomeType, "REALIZED_PNL"));

  console.log("REALIZED_PNL entries:");
  console.log("  Total rows: " + totalCount[0].count);
  console.log("  Unique tranIds: " + uniqueCount[0].count);
  console.log("  Duplicates: " + (Number(totalCount[0].count) - Number(uniqueCount[0].count)));

  // Get the sum with duplicates vs without
  const totalSum = await db
    .select({ sum: sql<number>`sum(cast(income as numeric))` })
    .from(incomeHistory)
    .where(eq(incomeHistory.incomeType, "REALIZED_PNL"));

  // Sum without duplicates
  const uniqueSum = await db.execute(sql`
    SELECT sum(cast(income as numeric)) as sum
    FROM (
      SELECT DISTINCT ON (tran_id) income
      FROM income_history
      WHERE income_type = 'REALIZED_PNL'
    ) t
  `);

  console.log("\nSum comparison:");
  console.log("  With duplicates: $" + Number(totalSum[0].sum).toFixed(2));
  console.log("  Without duplicates: $" + Number((uniqueSum as any).rows[0].sum).toFixed(2));

  // Same for COMMISSION
  const commTotal = await db
    .select({ count: sql<number>`count(*)`, sum: sql<number>`sum(cast(income as numeric))` })
    .from(incomeHistory)
    .where(eq(incomeHistory.incomeType, "COMMISSION"));

  const commUnique = await db.execute(sql`
    SELECT count(*) as count, sum(cast(income as numeric)) as sum
    FROM (
      SELECT DISTINCT ON (tran_id) income
      FROM income_history
      WHERE income_type = 'COMMISSION'
    ) t
  `);

  console.log("\nCOMMISSION:");
  console.log("  Total rows: " + commTotal[0].count + ", sum: $" + Number(commTotal[0].sum).toFixed(2));
  console.log("  Unique: " + (commUnique as any).rows[0].count + ", sum: $" + Number((commUnique as any).rows[0].sum).toFixed(2));

  // Same for FUNDING_FEE
  const fundTotal = await db
    .select({ count: sql<number>`count(*)`, sum: sql<number>`sum(cast(income as numeric))` })
    .from(incomeHistory)
    .where(eq(incomeHistory.incomeType, "FUNDING_FEE"));

  const fundUnique = await db.execute(sql`
    SELECT count(*) as count, sum(cast(income as numeric)) as sum
    FROM (
      SELECT DISTINCT ON (tran_id) income
      FROM income_history
      WHERE income_type = 'FUNDING_FEE'
    ) t
  `);

  console.log("\nFUNDING_FEE:");
  console.log("  Total rows: " + fundTotal[0].count + ", sum: $" + Number(fundTotal[0].sum).toFixed(2));
  console.log("  Unique: " + (fundUnique as any).rows[0].count + ", sum: $" + Number((fundUnique as any).rows[0].sum).toFixed(2));

  process.exit(0);
}

checkDuplicates().catch(e => {
  console.error(e);
  process.exit(1);
});
