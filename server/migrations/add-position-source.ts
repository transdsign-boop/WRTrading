import { db, pool } from "../db";
import { positions } from "@shared/schema";
import { eq, and, lt, gt } from "drizzle-orm";

async function addPositionSourceColumn() {
  console.log("🔄 Adding 'source' column to positions table...\n");

  try {
    // Add the source column with default 'BOT_CREATED'
    await pool.query(`
      ALTER TABLE positions
      ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'BOT_CREATED'
    `);

    console.log("✅ Column added successfully\n");

    // Find MPI3 credential ID
    const MPI3_ID = "407cb931-6376-477b-aa39-0a9f63aff0a6";
    const MPI3_CREATED = new Date("2025-11-07T18:40:48.000Z");

    // Mark positions created within 2 hours of MPI3 credential creation as IMPORTED
    // These are the positions that were on the exchange before the bot started
    const twoHoursAfter = new Date(MPI3_CREATED.getTime() + 2 * 60 * 60 * 1000);

    console.log("🔍 Finding positions to mark as IMPORTED...");
    console.log(`   MPI3 credential created: ${MPI3_CREATED}`);
    console.log(`   Marking positions created before: ${twoHoursAfter}\n`);

    const result = await db
      .update(positions)
      .set({ source: "IMPORTED" })
      .where(and(
        eq(positions.credentialId, MPI3_ID),
        lt(positions.createdAt, twoHoursAfter)
      ));

    console.log(`✅ Marked ${result.rowCount || 0} positions as IMPORTED\n`);

    console.log("✅ Migration completed successfully!");

  } catch (error: any) {
    console.error("❌ Migration failed:", error.message);
    throw error;
  }
}

addPositionSourceColumn()
  .then(() => {
    console.log("\n✅ Done!\n");
    process.exit(0);
  })
  .catch((error) => {
    console.error("Error:", error);
    process.exit(1);
  });
