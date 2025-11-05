import { db } from "./db";
import { positions, apiCredentials } from "@shared/schema";
import { eq } from "drizzle-orm";
import { AsterClient } from "./aster-client";

async function checkMarketPrice() {
  console.log("=== CHECKING MARKET PRICE vs TP/SL ===\n");

  // Get credentials
  const credsList = await db.select().from(apiCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);

  // Get orphaned positions
  const openPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "OPEN"));

  const orphaned = openPositions.filter(
    (p) => !p.takeProfitOrderId && !p.stopLossOrderId
  );

  for (const pos of orphaned) {
    console.log(`\n📍 ${pos.symbol} ${pos.side}`);

    try {
      const priceData = await client.getCurrentPrice(pos.symbol);
      const currentPrice = parseFloat(priceData.price);
      const entryPrice = parseFloat(pos.entryPrice);
      const tpPrice = parseFloat(pos.takeProfitPrice);
      const slPrice = parseFloat(pos.stopLossPrice);

      console.log(`   Entry:   $${entryPrice.toFixed(5)}`);
      console.log(`   Current: $${currentPrice.toFixed(5)}`);
      console.log(`   TP:      $${tpPrice.toFixed(5)}`);
      console.log(`   SL:      $${slPrice.toFixed(5)}`);

      if (pos.side === "LONG") {
        console.log("\n   LONG Position Analysis:");
        console.log(`   - TP triggers when price goes UP to $${tpPrice.toFixed(5)}`);
        console.log(`   - SL triggers when price goes DOWN to $${slPrice.toFixed(5)}`);

        const canPlaceTP = currentPrice < tpPrice;
        const canPlaceSL = currentPrice > slPrice;

        console.log(`\n   TP placeable: ${canPlaceTP ? "✅ YES" : "❌ NO"} (current ${currentPrice < tpPrice ? "<" : ">="} TP)`);
        console.log(`   SL placeable: ${canPlaceSL ? "✅ YES" : "❌ NO"} (current ${currentPrice > slPrice ? ">" : "<="} SL)`);

        if (!canPlaceTP) {
          console.log(`   ⚠️  TP would trigger immediately: current ($${currentPrice.toFixed(5)}) >= TP ($${tpPrice.toFixed(5)})`);
        }
        if (!canPlaceSL) {
          console.log(`   ⚠️  SL would trigger immediately: current ($${currentPrice.toFixed(5)}) <= SL ($${slPrice.toFixed(5)})`);
        }
      } else {
        // SHORT
        console.log("\n   SHORT Position Analysis:");
        console.log(`   - TP triggers when price goes DOWN to $${tpPrice.toFixed(5)}`);
        console.log(`   - SL triggers when price goes UP to $${slPrice.toFixed(5)}`);

        const canPlaceTP = currentPrice > tpPrice;
        const canPlaceSL = currentPrice < slPrice;

        console.log(`\n   TP placeable: ${canPlaceTP ? "✅ YES" : "❌ NO"} (current ${currentPrice > tpPrice ? ">" : "<="} TP)`);
        console.log(`   SL placeable: ${canPlaceSL ? "✅ YES" : "❌ NO"} (current ${currentPrice < slPrice ? "<" : ">="} SL)`);

        if (!canPlaceTP) {
          console.log(`   ⚠️  TP would trigger immediately: current ($${currentPrice.toFixed(5)}) <= TP ($${tpPrice.toFixed(5)})`);
        }
        if (!canPlaceSL) {
          console.log(`   ⚠️  SL would trigger immediately: current ($${currentPrice.toFixed(5)}) >= SL ($${slPrice.toFixed(5)})`);
        }
      }

      // Calculate P&L
      let pnlPercent: number;
      if (pos.side === "LONG") {
        pnlPercent = ((currentPrice - entryPrice) / entryPrice) * 100;
      } else {
        pnlPercent = ((entryPrice - currentPrice) / entryPrice) * 100;
      }

      console.log(`\n   Current P&L: ${pnlPercent > 0 ? "+" : ""}${pnlPercent.toFixed(2)}%`);

    } catch (error: any) {
      console.error(`   ❌ Error: ${error.message}`);
    }
  }

  process.exit(0);
}

checkMarketPrice().catch((error) => {
  console.error("❌ Error:", error);
  process.exit(1);
});
