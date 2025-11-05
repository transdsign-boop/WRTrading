import { db } from "./db";
import { sql } from "drizzle-orm";

async function migrateToPercentageSizing() {
  console.log("Migrating to percentage-based position sizing...");

  try {
    // Rename columns in asset_strategy_config table
    await db.execute(sql`
      ALTER TABLE asset_strategy_config
      RENAME COLUMN base_position_size_usd TO base_position_size_percent;
    `);

    await db.execute(sql`
      ALTER TABLE asset_strategy_config
      RENAME COLUMN max_position_size_usd TO max_position_size_percent;
    `);

    // Update existing values to reasonable percentages
    // Old default was $100 base, $1000 max
    // Convert to 2% base, 20% max as new defaults
    await db.execute(sql`
      UPDATE asset_strategy_config
      SET base_position_size_percent = '2',
          max_position_size_percent = '20'
      WHERE base_position_size_percent = '100';
    `);

    console.log("✓ Successfully migrated to percentage-based sizing");
    console.log("✓ Updated existing strategies to use default percentages (2% base, 20% max)");
  } catch (error) {
    console.error("Error during migration:", error);
    throw error;
  }
}

migrateToPercentageSizing()
  .then(() => {
    console.log("Done!");
    process.exit(0);
  })
  .catch((error) => {
    console.error("Failed:", error);
    process.exit(1);
  });
