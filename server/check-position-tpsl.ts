import { db } from "./db";
import { positions } from "@shared/schema";
import { eq } from "drizzle-orm";

async function checkPositionTpSl() {
  console.log("=== CHECKING POSITION TP/SL VALUES ===\n");

  // Get all open positions
  const openPositions = await db
    .select()
    .from(positions)
    .where(eq(positions.status, "OPEN"));

  for (const pos of openPositions) {
    console.log(`\n${pos.symbol} ${pos.side}`);
    console.log(`  Entry Price: ${pos.entryPrice}`);
    console.log(`  TP Price: ${pos.takeProfitPrice}`);
    console.log(`  SL Price: ${pos.stopLossPrice}`);

    const entry = parseFloat(pos.entryPrice);
    const tp = parseFloat(pos.takeProfitPrice);
    const sl = parseFloat(pos.stopLossPrice);

    // Calculate actual percentages
    if (pos.side === "LONG") {
      const tpPercent = ((tp - entry) / entry) * 100;
      const slPercent = ((entry - sl) / entry) * 100;
      console.log(`  TP is ${tpPercent.toFixed(2)}% ABOVE entry (profit when price goes UP)`);
      console.log(`  SL is ${slPercent.toFixed(2)}% BELOW entry (loss when price goes DOWN)`);
    } else {
      // SHORT
      const tpPercent = ((entry - tp) / entry) * 100;
      const slPercent = ((sl - entry) / entry) * 100;
      console.log(`  TP is ${tpPercent.toFixed(2)}% BELOW entry (profit when price goes DOWN)`);
      console.log(`  SL is ${slPercent.toFixed(2)}% ABOVE entry (loss when price goes UP)`);
    }
  }

  process.exit(0);
}

checkPositionTpSl().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
