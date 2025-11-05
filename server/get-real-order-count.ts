import { db } from "./db";
import { apiCredentials } from "@shared/schema";
import { AsterClient } from "./aster-client";

async function getRealOrderCount() {
  console.log("=== GETTING REAL ORDER COUNT ===\n");

  const credsList = await db.select().from(apiCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);

  // Get all positions
  const allPositions = await client.getPositions();
  const activePositions = allPositions.filter(pos => parseFloat(pos.positionAmt) !== 0);

  console.log(`Active positions: ${activePositions.length}\n`);

  // Get unique symbols
  const symbols = [...new Set(activePositions.map(pos => pos.symbol))];

  console.log(`Unique symbols with positions: ${symbols.join(", ")}\n`);

  // Fetch orders once per symbol to avoid duplicates
  const allOrders: any[] = [];
  const ordersBySymbol: Record<string, any[]> = {};

  for (const symbol of symbols) {
    try {
      const orders = await client.getOpenOrders(symbol);
      ordersBySymbol[symbol] = orders;
      allOrders.push(...orders);
      console.log(`${symbol}: ${orders.length} orders`);
    } catch (error: any) {
      console.error(`  Error fetching orders for ${symbol}: ${error.message}`);
    }
  }

  console.log(`\n${"=".repeat(60)}`);
  console.log(`Total unique orders on exchange: ${allOrders.length}`);
  console.log(`Expected (2 per position): ${activePositions.length * 2}`);

  const tpOrders = allOrders.filter(o => o.type === "TAKE_PROFIT").length;
  const slOrders = allOrders.filter(o => o.type === "STOP_MARKET" || o.type === "STOP").length;
  const otherOrders = allOrders.length - tpOrders - slOrders;

  console.log(`\nBreakdown:`);
  console.log(`  - Take Profit orders: ${tpOrders}`);
  console.log(`  - Stop Loss orders: ${slOrders}`);
  console.log(`  - Other orders: ${otherOrders}`);

  if (allOrders.length === activePositions.length * 2 && otherOrders === 0) {
    console.log(`\n✅ PERFECT - Exactly 2 orders per position!`);
  } else {
    console.log(`\n⚠️  Issue detected`);
    if (allOrders.length > activePositions.length * 2) {
      console.log(`   ${allOrders.length - (activePositions.length * 2)} extra orders`);
    } else {
      console.log(`   ${(activePositions.length * 2) - allOrders.length} missing orders`);
    }
  }

  // Show detailed breakdown per symbol
  console.log(`\n${"=".repeat(60)}`);
  console.log(`DETAILED BREAKDOWN BY SYMBOL:\n`);

  for (const symbol of symbols) {
    const symbolPositions = activePositions.filter(pos => pos.symbol === symbol);
    const orders = ordersBySymbol[symbol] || [];

    console.log(`${symbol}:`);
    console.log(`  Positions: ${symbolPositions.length}`);
    for (const pos of symbolPositions) {
      const amt = parseFloat(pos.positionAmt);
      const side = amt > 0 ? "LONG" : "SHORT";
      console.log(`    - ${side} (${pos.positionSide || "BOTH"}): ${Math.abs(amt)}`);
    }
    console.log(`  Orders: ${orders.length}`);
    console.log(`  Expected: ${symbolPositions.length * 2}`);
    if (orders.length !== symbolPositions.length * 2) {
      console.log(`  ⚠️  Mismatch!`);
    }
    console.log();
  }

  process.exit(0);
}

getRealOrderCount().catch((error) => {
  console.error("❌ Error:", error);
  process.exit(1);
});
