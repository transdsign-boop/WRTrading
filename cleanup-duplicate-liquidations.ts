import { db } from "./server/db";
import { liquidationEvents, trades } from "@shared/schema";
import { inArray, eq } from "drizzle-orm";

async function cleanupDuplicates() {
  console.log("🧹 Starting duplicate liquidation cleanup...");

  // Get all liquidations
  const allLiquidations = await db
    .select()
    .from(liquidationEvents)
    .orderBy(liquidationEvents.timestamp);

  console.log(`Total liquidations: ${allLiquidations.length}`);

  // Group by unique key and track duplicates
  const uniqueMap = new Map<string, typeof allLiquidations[0]>();
  const duplicateMap = new Map<string, string[]>(); // Maps keeper ID -> duplicate IDs

  for (const liq of allLiquidations) {
    const key = `${liq.pair}-${liq.side}-${liq.amount}-${liq.price}-${new Date(liq.timestamp).getTime()}`;

    if (uniqueMap.has(key)) {
      // This is a duplicate
      const keeper = uniqueMap.get(key)!;
      if (!duplicateMap.has(keeper.id)) {
        duplicateMap.set(keeper.id, []);
      }
      duplicateMap.get(keeper.id)!.push(liq.id);
    } else {
      // First occurrence - keep it
      uniqueMap.set(key, liq);
    }
  }

  const totalDuplicates = Array.from(duplicateMap.values()).reduce((sum, arr) => sum + arr.length, 0);
  console.log(`Unique liquidations: ${uniqueMap.size}`);
  console.log(`Duplicates to remove: ${totalDuplicates}`);

  if (totalDuplicates === 0) {
    console.log("✅ No duplicates found!");
    return;
  }

  let deleted = 0;
  let tradesUpdated = 0;

  // Process each group of duplicates
  for (const [keeperId, duplicateIds] of duplicateMap.entries()) {
    // Update any trades that reference the duplicates to point to the keeper
    for (const dupId of duplicateIds) {
      const result = await db
        .update(trades)
        .set({ liquidationEventId: keeperId })
        .where(eq(trades.liquidationEventId, dupId));

      // Note: result doesn't give us count in Drizzle, but we can log progress
    }

    // Delete the duplicates
    await db
      .delete(liquidationEvents)
      .where(inArray(liquidationEvents.id, duplicateIds));

    deleted += duplicateIds.length;
    if (deleted % 100 === 0 || deleted === totalDuplicates) {
      console.log(`Progress: ${deleted}/${totalDuplicates} duplicates removed...`);
    }
  }

  console.log(`✅ Cleanup complete! Removed ${deleted} duplicate liquidations.`);
  console.log(`Database now has ${uniqueMap.size} unique liquidations.`);
}

cleanupDuplicates()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Error during cleanup:", error);
    process.exit(1);
  });
