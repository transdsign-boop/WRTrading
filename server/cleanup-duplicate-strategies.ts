import { db } from "./db";
import { assetStrategyConfig } from "../shared/schema";
import { eq, and, sql } from "drizzle-orm";

async function cleanupDuplicateStrategies() {
  console.log("🧹 Starting cleanup of duplicate strategies...\n");

  try {
    // Find all strategies
    const allStrategies = await db
      .select()
      .from(assetStrategyConfig)
      .orderBy(assetStrategyConfig.credentialId, assetStrategyConfig.symbol, assetStrategyConfig.updatedAt);

    console.log(`📊 Found ${allStrategies.length} total strategies\n`);

    // Group by credentialId + symbol
    const grouped = new Map<string, typeof allStrategies>();

    for (const strategy of allStrategies) {
      const key = `${strategy.credentialId}:${strategy.symbol}`;
      if (!grouped.has(key)) {
        grouped.set(key, []);
      }
      grouped.get(key)!.push(strategy);
    }

    console.log(`🔍 Found ${grouped.size} unique credential+symbol combinations\n`);

    let duplicatesFound = 0;
    let duplicatesDeleted = 0;

    // Find and delete duplicates
    for (const [key, strategies] of grouped.entries()) {
      if (strategies.length > 1) {
        duplicatesFound += strategies.length - 1;
        const [credentialId, symbol] = key.split(':');

        console.log(`⚠️  Found ${strategies.length} duplicates for ${symbol} (credential: ${credentialId})`);

        // Keep the most recently updated one
        const toKeep = strategies[strategies.length - 1]; // Last one (most recent due to orderBy)
        const toDelete = strategies.slice(0, -1); // All but the last one

        console.log(`   ✅ Keeping: ${toKeep.id} (updated: ${toKeep.updatedAt})`);

        // Delete the older duplicates
        for (const duplicate of toDelete) {
          console.log(`   ❌ Deleting: ${duplicate.id} (updated: ${duplicate.updatedAt})`);

          await db
            .delete(assetStrategyConfig)
            .where(eq(assetStrategyConfig.id, duplicate.id));

          duplicatesDeleted++;
        }

        console.log();
      }
    }

    console.log("\n📈 Cleanup Summary:");
    console.log(`   Total strategies: ${allStrategies.length}`);
    console.log(`   Unique combinations: ${grouped.size}`);
    console.log(`   Duplicates found: ${duplicatesFound}`);
    console.log(`   Duplicates deleted: ${duplicatesDeleted}`);
    console.log(`   Remaining strategies: ${allStrategies.length - duplicatesDeleted}`);

    if (duplicatesDeleted === 0) {
      console.log("\n✨ No duplicates found! Database is clean.");
    } else {
      console.log("\n✅ Cleanup complete!");
    }

  } catch (error) {
    console.error("❌ Error during cleanup:", error);
    throw error;
  }
}

// Run the cleanup
cleanupDuplicateStrategies()
  .then(() => {
    console.log("\n🎉 Script finished successfully");
    process.exit(0);
  })
  .catch((error) => {
    console.error("\n💥 Script failed:", error);
    process.exit(1);
  });
