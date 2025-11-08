import { db } from "./server/db";
import { sql } from "drizzle-orm";

async function addCloseReason() {
  console.log("Adding close_reason column to trades table...");

  try {
    await db.execute(sql`
      ALTER TABLE trades
      ADD COLUMN IF NOT EXISTS close_reason TEXT
    `);
    console.log("✅ Column added successfully!");
  } catch (error: any) {
    console.log("Column might already exist:", error.message);
  }

  process.exit(0);
}

addCloseReason();
