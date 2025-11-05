import { storage } from "./storage";
import { AsterClient } from "./aster-client";
import { db } from "./db";
import { apiCredentials } from "@shared/schema";

/**
 * Fix duplicate positions in database
 *
 * When there are multiple DB positions for the same exchange position,
 * keep the older one and close the duplicates as "DUPLICATE"
 */
async function fixDuplicatePositions() {
  console.log("🔍 Checking for duplicate positions...\n");

  // Get credentials
  const credsList = await db.select().from(apiCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);

  // Get all open positions from database
  const dbPositions = await storage.getOpenPositions();
  console.log(`Found ${dbPositions.length} open position(s) in database\n`);

  // Get actual positions from exchange
  const exchangePositions = await client.getPositions();
  const activeExchangePositions = exchangePositions.filter(
    (pos) => parseFloat(pos.positionAmt) !== 0
  );
  console.log(`Found ${activeExchangePositions.length} position(s) on exchange\n`);

  // Group database positions by symbol+side
  const positionGroups = new Map<string, typeof dbPositions>();
  for (const pos of dbPositions) {
    const key = `${pos.symbol}-${pos.side}`;
    if (!positionGroups.has(key)) {
      positionGroups.set(key, []);
    }
    positionGroups.get(key)!.push(pos);
  }

  // Find and fix duplicates
  let duplicatesFound = 0;
  let duplicatesClosed = 0;

  for (const [key, positions] of positionGroups) {
    if (positions.length <= 1) continue;

    console.log(`⚠️  Found ${positions.length} duplicate positions for ${key}:`);

    // Sort by creation date (oldest first)
    positions.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    // Keep the first (oldest) position
    const keepPosition = positions[0];
    console.log(`   ✅ KEEPING: ${keepPosition.id} (created ${keepPosition.createdAt})`);

    // Close the duplicates
    for (let i = 1; i < positions.length; i++) {
      const duplicate = positions[i];
      console.log(`   ❌ CLOSING: ${duplicate.id} (created ${duplicate.createdAt})`);

      try {
        await storage.closePosition(duplicate.id, "DUPLICATE", "0");
        duplicatesClosed++;
        console.log(`      ✅ Closed as duplicate`);
      } catch (error: any) {
        console.error(`      ⚠️  Failed to close: ${error.message}`);
      }

      duplicatesFound++;
    }

    console.log();
  }

  console.log("============================================================");
  if (duplicatesFound > 0) {
    console.log(`✅ Fixed ${duplicatesClosed}/${duplicatesFound} duplicate position(s)`);
  } else {
    console.log("✅ No duplicate positions found");
  }
  console.log("============================================================\n");

  // Now clean up any extra TP/SL orders
  console.log("🧹 Cleaning up TP/SL orders...");

  const openPositions = await storage.getOpenPositions();
  console.log(`Now have ${openPositions.length} open position(s) in database\n`);

  for (const pos of openPositions) {
    console.log(`Checking ${pos.symbol} ${pos.side}...`);

    try {
      const openOrders = await client.getOpenOrders(pos.symbol);

      // Find all TP/SL orders
      const tpSlOrders = openOrders.filter(order => {
        const isTpSlType =
          order.type === "TAKE_PROFIT" ||
          order.type === "STOP_MARKET" ||
          order.type === "STOP" ||
          (order.type === "LIMIT" && (order.positionSide && order.positionSide !== "BOTH"));

        // In hedge mode, match position side
        if (order.positionSide && order.positionSide !== "BOTH") {
          return isTpSlType && order.positionSide === pos.side;
        }

        return isTpSlType;
      });

      console.log(`  Found ${tpSlOrders.length} TP/SL order(s)`);

      if (tpSlOrders.length > 2) {
        console.log(`  ⚠️  Too many TP/SL orders! Canceling all and will recreate...`);

        for (const order of tpSlOrders) {
          try {
            await client.cancelOrder({ symbol: pos.symbol, orderId: order.orderId });
            console.log(`    ✅ Canceled order #${order.orderId}`);
          } catch (error: any) {
            console.log(`    ⚠️  Failed to cancel #${order.orderId}: ${error.message}`);
          }
        }

        console.log(`  ℹ️  Run the reconcile script to recreate TP/SL orders`);
      } else if (tpSlOrders.length === 2) {
        console.log(`  ✅ Correct number of TP/SL orders`);
      }
    } catch (error: any) {
      console.error(`  ⚠️  Error checking orders: ${error.message}`);
    }

    console.log();
  }

  process.exit(0);
}

fixDuplicatePositions().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
