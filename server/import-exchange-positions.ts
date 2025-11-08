import { db } from "./db";
import { apiCredentials, positions } from "@shared/schema";
import { AsterClient } from "./aster-client";
import { eq, and } from "drizzle-orm";

async function importExchangePositions() {
  console.log("📥 IMPORTING EXCHANGE POSITIONS TO DATABASE\n");

  // Get MPI TRST credential
  const credentials = await db
    .select()
    .from(apiCredentials);

  const mpiTrst = credentials.find(c => c.name === "MPI TRST");

  if (!mpiTrst) {
    console.error("❌ MPI TRST credential not found!");
    return;
  }

  console.log(`📌 Credential: ${mpiTrst.name} (${mpiTrst.id})\n`);

  try {
    const client = new AsterClient(mpiTrst);

    // Get positions from exchange
    const exchangePositions = await client.getPositions();

    // Filter for open positions (non-zero size)
    const openPositions = exchangePositions.filter((p: any) => {
      const size = Math.abs(parseFloat(p.positionAmt));
      return size > 0;
    });

    console.log(`Found ${openPositions.length} open positions on exchange\n`);

    let imported = 0;
    let updated = 0;
    let skipped = 0;

    for (const exPos of openPositions) {
      const size = parseFloat(exPos.positionAmt);
      const side = size > 0 ? "LONG" : "SHORT";
      const absSize = Math.abs(size);

      console.log(`\nProcessing: ${exPos.symbol} ${side}`);

      // Check if position already exists in database
      const existing = await db
        .select()
        .from(positions)
        .where(
          and(
            eq(positions.credentialId, mpiTrst.id),
            eq(positions.symbol, exPos.symbol),
            eq(positions.side, side),
            eq(positions.status, "OPEN")
          )
        )
        .limit(1);

      if (existing.length > 0) {
        console.log(`  ✓ Already exists in database (ID: ${existing[0].id})`);

        // Update the position data
        await db
          .update(positions)
          .set({
            currentSize: absSize.toString(),
            currentPrice: exPos.markPrice,
            unrealizedPnl: exPos.unRealizedProfit,
            updatedAt: new Date(),
          })
          .where(eq(positions.id, existing[0].id));

        updated++;
      } else {
        console.log(`  + Creating new position in database`);

        // Create new position
        await db.insert(positions).values({
          credentialId: mpiTrst.id,
          symbol: exPos.symbol,
          side: side,
          status: "OPEN",
          entryPrice: exPos.entryPrice,
          currentPrice: exPos.markPrice,
          currentSize: absSize.toString(),
          totalCostUsd: (absSize * parseFloat(exPos.entryPrice)).toString(),
          leverage: parseInt(exPos.leverage),
          marginType: exPos.isolated ? "isolated" : "cross",
          unrealizedPnl: exPos.unRealizedProfit,
          takeProfitPrice: "0", // Will be set by position monitor
          stopLossPrice: "0", // Will be set by position monitor
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        imported++;
      }
    }

    console.log(`\n${"=".repeat(70)}`);
    console.log("✅ IMPORT COMPLETE");
    console.log("=".repeat(70));
    console.log(`Imported: ${imported}`);
    console.log(`Updated: ${updated}`);
    console.log(`Skipped: ${skipped}`);
    console.log(`Total open positions: ${imported + updated + skipped}`);

  } catch (error: any) {
    console.error(`\n❌ Error:`, error.message);
    throw error;
  }
}

importExchangePositions()
  .then(() => {
    console.log("\n✅ Done!\n");
    process.exit(0);
  })
  .catch((error) => {
    console.error("Error:", error);
    process.exit(1);
  });
