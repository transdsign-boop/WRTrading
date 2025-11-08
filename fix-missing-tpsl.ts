import { db } from "./server/db";
import { positions, assetStrategyConfig, apiCredentials } from "@shared/schema";
import { eq, and, isNull } from "drizzle-orm";
import { AsterClient } from "./server/aster-client";
import { OrderExecutor } from "./server/trading/order-executor";
import { storage } from "./server/storage";

async function fixMissingTpSl() {
  console.log("=== FIXING MISSING TP/SL ORDERS ===\n");

  // Get positions missing TP or SL
  const missingTpSl = await db
    .select()
    .from(positions)
    .where(
      and(
        eq(positions.status, "OPEN"),
        // Missing either TP or SL
        isNull(positions.takeProfitOrderId)
      )
    );

  console.log(`Found ${missingTpSl.length} positions missing TP/SL orders\n`);

  if (missingTpSl.length === 0) {
    console.log("✅ All positions have TP/SL orders!");
    process.exit(0);
  }

  // Get API credentials
  const creds = await db.select().from(apiCredentials).limit(1);
  if (creds.length === 0) {
    console.error("❌ No API credentials found");
    process.exit(1);
  }

  const client = new AsterClient(creds[0]);
  const orderExecutor = new OrderExecutor();
  await orderExecutor.setAsterClient(client, creds[0].id);

  // Get live positions from exchange
  const livePositions = await client.getPositions();
  console.log(`Fetched ${livePositions.length} live positions from exchange\n`);

  for (const pos of missingTpSl) {
    console.log(`\n📌 Fixing ${pos.symbol} ${pos.side}...`);

    // Find live position
    const livePos = livePositions.find(lp => {
      const matchesSymbol = lp.symbol === pos.symbol;
      const hasPosition = parseFloat(lp.positionAmt) !== 0;

      // In hedge mode, match position side
      if (lp.positionSide && lp.positionSide !== "BOTH") {
        return matchesSymbol && hasPosition && lp.positionSide === pos.side;
      }

      // In one-way mode, match by direction
      const isLong = parseFloat(lp.positionAmt) > 0;
      const matchesSide = (pos.side === "LONG" && isLong) || (pos.side === "SHORT" && !isLong);
      return matchesSymbol && hasPosition && matchesSide;
    });

    if (!livePos) {
      console.log(`   ⚠️  Position not found on exchange - might be closed`);
      continue;
    }

    const liveEntryPrice = parseFloat(livePos.entryPrice);
    const liveSize = Math.abs(parseFloat(livePos.positionAmt));

    console.log(`   Live entry: $${liveEntryPrice.toFixed(4)}, size: ${liveSize}`);

    // Get strategy config
    const strategyConfig = await storage.getAssetStrategyConfig(pos.symbol, pos.credentialId);
    if (!strategyConfig) {
      console.log(`   ❌ No strategy config found for ${pos.symbol}`);
      continue;
    }

    const tpPercent = parseFloat(strategyConfig.takeProfitPercent);
    const slPercent = parseFloat(strategyConfig.stopLossPercent);

    // Calculate TP/SL prices
    let tpPrice: number;
    let slPrice: number;

    if (pos.side === "LONG") {
      tpPrice = liveEntryPrice * (1 + tpPercent / 100);
      slPrice = liveEntryPrice * (1 - slPercent / 100);
    } else {
      tpPrice = liveEntryPrice * (1 - tpPercent / 100);
      slPrice = liveEntryPrice * (1 + slPercent / 100);
    }

    console.log(`   TP: $${tpPrice.toFixed(4)} (${tpPercent}%), SL: $${slPrice.toFixed(4)} (${slPercent}%)`);

    try {
      // Place TP/SL orders
      const result = await orderExecutor.cleanupAndPlaceTpSlOrders(
        pos.symbol,
        pos.side as "LONG" | "SHORT",
        liveSize,
        tpPrice,
        slPrice
      );

      console.log(`   ✅ Placed TP/SL orders: TP=${result.takeProfitOrderId}, SL=${result.stopLossOrderId}`);

      // Update position in DB
      await storage.updatePosition(pos.id, {
        entryPrice: liveEntryPrice.toString(),
        currentSize: liveSize.toString(),
        takeProfitPrice: tpPrice.toString(),
        stopLossPrice: slPrice.toString(),
        takeProfitOrderId: result.takeProfitOrderId,
        stopLossOrderId: result.stopLossOrderId,
      });

      console.log(`   ✅ Updated position in database`);
    } catch (error: any) {
      console.error(`   ❌ Failed to place TP/SL orders:`, error.message);
      console.error(`   Stack:`, error.stack);
    }
  }

  console.log("\n\n=== DONE ===");
  process.exit(0);
}

fixMissingTpSl().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
