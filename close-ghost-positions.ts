import { db } from "./server/db";
import { positions, apiCredentials } from "@shared/schema";
import { eq, and, isNull } from "drizzle-orm";
import { AsterClient } from "./server/aster-client";

async function closeGhostPositions() {
  console.log("=== CLOSING GHOST POSITIONS (positions in DB but not on exchange) ===\n");

  // Get all open positions
  const openPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "OPEN"));

  console.log(`Found ${openPositions.length} open positions in database\n`);

  // Get API credentials
  const creds = await db.select().from(apiCredentials).limit(1);
  if (creds.length === 0) {
    console.error("❌ No API credentials found");
    process.exit(1);
  }

  const client = new AsterClient(creds[0]);

  // Get live positions from exchange
  const livePositions = await client.getPositions();
  console.log(`Found ${livePositions.length} live positions on exchange\n`);

  let closedCount = 0;

  for (const pos of openPositions) {
    // Check if position exists on exchange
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
      console.log(`👻 Ghost position found: ${pos.symbol} ${pos.side} (ID: ${pos.id})`);
      console.log(`   Closing in database...`);

      await db
        .update(positions)
        .set({
          status: "CLOSED",
          closedAt: new Date(),
        })
        .where(eq(positions.id, pos.id));

      console.log(`   ✅ Closed\n`);
      closedCount++;
    }
  }

  console.log(`\n=== SUMMARY ===`);
  console.log(`Total ghost positions closed: ${closedCount}`);

  process.exit(0);
}

closeGhostPositions().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
