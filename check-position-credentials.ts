import { db } from "./server/db";
import { positions, apiCredentials, assetStrategyConfig } from "@shared/schema";
import { eq, and } from "drizzle-orm";

async function checkPositionCredentials() {
  console.log("=== CHECKING POSITION-CREDENTIAL ASSIGNMENTS ===\n");

  // Get all credentials
  const creds = await db.select().from(apiCredentials);
  const credMap = new Map(creds.map(c => [c.id, c.name]));

  console.log(`Credentials:`);
  for (const cred of creds) {
    console.log(`  ${cred.name}: ${cred.id}`);
  }
  console.log();

  // Get all open positions
  const openPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "OPEN"));

  console.log(`Found ${openPositions.length} open positions\n`);

  // Group by credential
  const byCredential = new Map<string, any[]>();
  for (const pos of openPositions) {
    const credName = credMap.get(pos.credentialId) || "UNKNOWN";
    if (!byCredential.has(credName)) {
      byCredential.set(credName, []);
    }
    byCredential.get(credName)!.push(pos);
  }

  for (const [credName, positions] of byCredential) {
    console.log(`${credName}: ${positions.length} positions`);

    // Sample a few positions with their TP/SL configs
    for (const pos of positions.slice(0, 5)) {
      const config = await db
        .select()
        .from(assetStrategyConfig)
        .where(
          and(
            eq(assetStrategyConfig.credentialId, pos.credentialId),
            eq(assetStrategyConfig.symbol, pos.symbol)
          )
        )
        .limit(1);

      console.log(`  ${pos.symbol} ${pos.side}:`);
      console.log(`    Position TP: ${pos.takeProfitPrice}, SL: ${pos.stopLossPrice}`);
      if (config[0]) {
        console.log(`    Config TP: ${config[0].takeProfitPercent}%, SL: ${config[0].stopLossPercent}%`);

        // Calculate what the TP price should be
        const entryPrice = parseFloat(pos.entryPrice);
        const tpPercent = parseFloat(config[0].takeProfitPercent);
        let expectedTP: number;
        if (pos.side === "LONG") {
          expectedTP = entryPrice * (1 + tpPercent / 100);
        } else {
          expectedTP = entryPrice * (1 - tpPercent / 100);
        }

        const actualTP = parseFloat(pos.takeProfitPrice);
        const diff = Math.abs(((actualTP - expectedTP) / expectedTP) * 100);

        if (diff > 0.1) {
          console.log(`    ⚠️  MISMATCH! Expected TP: ${expectedTP.toFixed(4)}, Actual: ${actualTP.toFixed(4)} (${diff.toFixed(2)}% diff)`);
        }
      } else {
        console.log(`    ❌ NO CONFIG FOUND!`);
      }
    }
    console.log();
  }

  process.exit(0);
}

checkPositionCredentials().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
