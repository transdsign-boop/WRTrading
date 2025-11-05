import { db } from "./db";
import { sql } from "drizzle-orm";

async function migrateTradingSchema() {
  console.log("Dropping old positions and trades tables...");

  try {
    // Drop old tables
    await db.execute(sql`DROP TABLE IF EXISTS trades CASCADE`);
    await db.execute(sql`DROP TABLE IF EXISTS positions CASCADE`);

    console.log("✓ Old tables dropped successfully");
    console.log("Now run: npm run db:push");
  } catch (error) {
    console.error("Error migrating schema:", error);
    process.exit(1);
  }

  process.exit(0);
}

migrateTradingSchema();
