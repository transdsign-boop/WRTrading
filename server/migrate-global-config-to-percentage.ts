import { db } from "./db";
import { sql } from "drizzle-orm";

async function migrateGlobalConfigToPercentage() {
  console.log("Migrating global config Max Capital Per Asset to percentage...");

  try {
    // Rename column in trading_config table
    await db.execute(sql`
      ALTER TABLE trading_config
      RENAME COLUMN max_capital_per_asset TO max_capital_per_asset_percent;
    `);

    // Update existing value to reasonable percentage
    // Old default was $1000, convert to 25% as new default
    await db.execute(sql`
      UPDATE trading_config
      SET max_capital_per_asset_percent = '25'
      WHERE max_capital_per_asset_percent = '1000';
    `);

    console.log("✓ Successfully migrated global config to percentage-based");
    console.log("✓ Updated max capital per asset from $1000 → 25%");
  } catch (error) {
    console.error("Error during migration:", error);
    throw error;
  }
}

migrateGlobalConfigToPercentage()
  .then(() => {
    console.log("Done!");
    process.exit(0);
  })
  .catch((error) => {
    console.error("Failed:", error);
    process.exit(1);
  });
