import { db } from "./db";
import { positions, apiCredentials } from "@shared/schema";
import { eq, and } from "drizzle-orm";

async function checkPositions() {
  console.log("🔍 CHECKING POSITIONS\n");

  // Get all credentials
  const credentials = await db.select().from(apiCredentials);

  for (const cred of credentials) {
    console.log(`\n${"=".repeat(70)}`);
    console.log(`📌 Credential: ${cred.name} (${cred.id})`);
    console.log("=".repeat(70));

    // Get all positions for this credential
    const allPositions = await db
      .select()
      .from(positions)
      .where(eq(positions.credentialId, cred.id));

    console.log(`\nTotal positions in database: ${allPositions.length}`);

    // Get open positions
    const openPositions = await db
      .select()
      .from(positions)
      .where(
        and(
          eq(positions.credentialId, cred.id),
          eq(positions.status, "OPEN")
        )
      );

    console.log(`Open positions: ${openPositions.length}`);

    if (openPositions.length > 0) {
      console.log("\nOpen Positions:");
      for (const pos of openPositions) {
        console.log(`  - ${pos.symbol} ${pos.side} | Entry: $${pos.entryPrice} | Size: ${pos.currentSize} | Status: ${pos.status}`);
      }
    }

    // Get closed positions
    const closedPositions = await db
      .select()
      .from(positions)
      .where(
        and(
          eq(positions.credentialId, cred.id),
          eq(positions.status, "CLOSED")
        )
      );

    console.log(`\nClosed positions: ${closedPositions.length}`);
  }

  // Check for positions without credentialId
  console.log(`\n${"=".repeat(70)}`);
  console.log("🔍 Checking for positions WITHOUT credentialId");
  console.log("=".repeat(70));

  const allPositions = await db.select().from(positions);
  const positionsWithoutCredential = allPositions.filter(p => !p.credentialId);

  console.log(`\nPositions without credentialId: ${positionsWithoutCredential.length}`);

  if (positionsWithoutCredential.length > 0) {
    console.log("\n⚠️  Found positions without credentialId:");
    for (const pos of positionsWithoutCredential.slice(0, 10)) {
      console.log(`  - ID: ${pos.id} | ${pos.symbol} ${pos.side} | Status: ${pos.status}`);
    }
    if (positionsWithoutCredential.length > 10) {
      console.log(`  ... and ${positionsWithoutCredential.length - 10} more`);
    }
  }

  console.log("\n" + "=".repeat(70));
}

checkPositions()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Error:", error);
    process.exit(1);
  });
