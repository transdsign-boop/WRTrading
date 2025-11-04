import { db } from "./db";
import { liquidationEvents } from "@shared/schema";

async function clearLiquidations() {
  console.log("🗑️  Clearing all liquidations from database...");

  await db.delete(liquidationEvents);

  console.log("✅ All liquidations cleared!");
  process.exit(0);
}

clearLiquidations().catch(error => {
  console.error("❌ Error:", error);
  process.exit(1);
});
