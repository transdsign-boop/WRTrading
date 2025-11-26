import { db } from "./db";
import { sql } from "drizzle-orm";

async function cleanupDuplicateIncome() {
  console.log("🧹 Cleaning up duplicate income_history entries...\n");

  // First, count before cleanup
  const beforeCount = await db.execute(sql`SELECT count(*) as count FROM income_history`);
  console.log(`Before cleanup: ${(beforeCount as any).rows[0].count} rows`);

  // Delete duplicates, keeping only one row per tran_id (the one with the earliest id)
  // This uses a CTE to identify duplicates and delete them
  const deleteResult = await db.execute(sql`
    DELETE FROM income_history
    WHERE id IN (
      SELECT id FROM (
        SELECT id, ROW_NUMBER() OVER (
          PARTITION BY tran_id
          ORDER BY id
        ) as row_num
        FROM income_history
      ) t
      WHERE t.row_num > 1
    )
  `);

  console.log(`Deleted rows: ${(deleteResult as any).rowCount || 'unknown'}`);

  // Count after cleanup
  const afterCount = await db.execute(sql`SELECT count(*) as count FROM income_history`);
  console.log(`After cleanup: ${(afterCount as any).rows[0].count} rows`);

  // Verify by income type
  const byType = await db.execute(sql`
    SELECT
      income_type,
      count(*) as count,
      sum(cast(income as numeric)) as total
    FROM income_history
    GROUP BY income_type
  `);

  console.log("\nAfter cleanup by type:");
  for (const row of (byType as any).rows) {
    console.log(`  ${row.income_type}: ${row.count} entries, total: $${Number(row.total).toFixed(2)}`);
  }

  process.exit(0);
}

cleanupDuplicateIncome().catch(e => {
  console.error(e);
  process.exit(1);
});
