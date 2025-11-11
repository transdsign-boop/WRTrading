import { pool } from "../db";

async function addBalanceSnapshotsTable() {
  console.log("🔄 Creating balance_snapshots table...\n");

  try {
    // Create the balance_snapshots table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS balance_snapshots (
        id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
        credential_id VARCHAR NOT NULL REFERENCES api_credentials(id) ON DELETE CASCADE,
        balance DECIMAL(20, 8) NOT NULL,
        timestamp TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);

    console.log("✅ Table created successfully\n");

    // Create index for efficient queries
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_balance_snapshots_credential_time
      ON balance_snapshots(credential_id, timestamp DESC)
    `);

    console.log("✅ Index created successfully\n");
    console.log("✅ Migration completed successfully!");

  } catch (error: any) {
    console.error("❌ Migration failed:", error.message);
    throw error;
  }
}

addBalanceSnapshotsTable()
  .then(() => {
    console.log("\n✅ Done!\n");
    process.exit(0);
  })
  .catch((error) => {
    console.error("Error:", error);
    process.exit(1);
  });
