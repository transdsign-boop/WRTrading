import { db } from "./server/db";
import { sql } from "drizzle-orm";

async function addColumn() {
  console.log("Adding initial_balance column to trading_config...");

  try {
    await db.execute(sql`
      ALTER TABLE trading_config
      ADD COLUMN IF NOT EXISTS initial_balance DECIMAL(20, 2)
    `);
    console.log("✅ Column added successfully!");
  } catch (error: any) {
    console.log("Column might already exist:", error.message);
  }

  process.exit(0);
}

addColumn();
