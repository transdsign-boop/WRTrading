import { db } from "./db";
import { sql } from "drizzle-orm";

async function addUniqueConstraint() {
  console.log("Adding unique constraint on tran_id...");

  try {
    // Check if constraint already exists
    const existing = await db.execute(sql`
      SELECT constraint_name
      FROM information_schema.table_constraints
      WHERE table_name = 'income_history'
        AND constraint_type = 'UNIQUE'
        AND constraint_name LIKE '%tran_id%'
    `);

    if ((existing as any).rows.length > 0) {
      console.log("Unique constraint already exists");
      process.exit(0);
    }

    // Add the unique constraint
    await db.execute(sql`
      ALTER TABLE income_history
      ADD CONSTRAINT income_history_tran_id_unique UNIQUE (tran_id)
    `);

    console.log("✓ Added unique constraint on tran_id");
  } catch (error: any) {
    if (error.message.includes("already exists")) {
      console.log("Constraint already exists");
    } else {
      throw error;
    }
  }

  process.exit(0);
}

addUniqueConstraint().catch(e => {
  console.error(e);
  process.exit(1);
});
