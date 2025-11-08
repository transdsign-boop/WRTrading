import { db } from "./server/db";
import { positions, assetStrategyConfig } from "@shared/schema";
import { eq } from "drizzle-orm";

async function checkTpSlOrders() {
  console.log("=== CHECKING TP/SL ORDERS ===\n");

  // Get all open positions
  const openPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "OPEN"));

  console.log(`Found ${openPositions.length} open position(s)\n`);

  for (const pos of openPositions) {
    console.log(`Position: ${pos.symbol} ${pos.side}`);
    console.log(`  TP Order ID: ${pos.takeProfitOrderId || "MISSING!"}`);
    console.log(`  SL Order ID: ${pos.stopLossOrderId || "MISSING!"}`);
    console.log(`  Entry Price: $${pos.entryPrice}`);
    console.log(`  TP Price: $${pos.takeProfitPrice}`);
    console.log(`  SL Price: $${pos.stopLossPrice}`);
    console.log();
  }

  // Check strategy configs
  console.log("\n=== STRATEGY CONFIGS ===\n");
  const configs = await db.select().from(assetStrategyConfig);
  console.log(`Found ${configs.length} strategy config(s)\n`);

  for (const config of configs) {
    console.log(`${config.symbol}:`);
    console.log(`  TP: ${config.takeProfitPercent}%`);
    console.log(`  SL: ${config.stopLossPercent}%`);
    console.log(`  Enabled: ${config.enabled}`);
    console.log();
  }

  process.exit(0);
}

checkTpSlOrders().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
