import { db } from "./db";
import { positions, apiCredentials } from "@shared/schema";
import { eq, and } from "drizzle-orm";
import { AsterClient } from "./aster-client";

async function checkAsterPositions() {
  console.log("=== CHECKING ASTER POSITIONS ===\n");

  const credsList = await db.select().from(apiCredentials).limit(1);
  if (!credsList || credsList.length === 0) {
    console.error("❌ No exchange credentials found");
    process.exit(1);
  }

  const client = new AsterClient(credsList[0]);

  // Get DB positions
  console.log("DATABASE POSITIONS:");
  const dbPositions = await db
    .select()
    .from(positions)
    .where(and(
      eq(positions.symbol, "ASTERUSDT"),
      eq(positions.status, "OPEN")
    ));

  if (dbPositions.length === 0) {
    console.log("No open ASTERUSDT positions in database\n");
  } else {
    for (const pos of dbPositions) {
      console.log(`\n📍 ${pos.side}:`);
      console.log(`   Position ID: ${pos.id}`);
      console.log(`   Entry Price: $${pos.entryPrice}`);
      console.log(`   Current Size: ${pos.currentSize}`);
      console.log(`   TP Price: $${pos.takeProfitPrice}`);
      console.log(`   SL Price: $${pos.stopLossPrice}`);
      console.log(`   TP Order ID: ${pos.takeProfitOrderId || "NONE"}`);
      console.log(`   SL Order ID: ${pos.stopLossOrderId || "NONE"}`);
      console.log(`   Status: ${pos.status}`);
    }
    console.log();
  }

  // Get exchange positions
  console.log("=".repeat(60));
  console.log("EXCHANGE POSITIONS:");
  const exchangePositions = await client.getPositions();
  const asterPositions = exchangePositions.filter(pos =>
    pos.symbol === "ASTERUSDT" && parseFloat(pos.positionAmt) !== 0
  );

  if (asterPositions.length === 0) {
    console.log("No open ASTERUSDT positions on exchange\n");
  } else {
    for (const pos of asterPositions) {
      const amt = parseFloat(pos.positionAmt);
      const side = amt > 0 ? "LONG" : "SHORT";
      console.log(`\n📍 ${side} (${pos.positionSide || "BOTH"}):`);
      console.log(`   Amount: ${pos.positionAmt}`);
      console.log(`   Entry Price: $${pos.entryPrice}`);
      console.log(`   Mark Price: $${pos.markPrice}`);
      console.log(`   Unrealized PnL: $${pos.unRealizedProfit}`);
      console.log(`   Liquidation Price: $${pos.liquidationPrice}`);

      // Calculate if target hit
      const entryPrice = parseFloat(pos.entryPrice);
      const markPrice = parseFloat(pos.markPrice);

      if (side === "LONG") {
        const pnlPercent = ((markPrice - entryPrice) / entryPrice) * 100;
        console.log(`   PnL: ${pnlPercent.toFixed(2)}%`);
      } else {
        const pnlPercent = ((entryPrice - markPrice) / entryPrice) * 100;
        console.log(`   PnL: ${pnlPercent.toFixed(2)}%`);
      }
    }
    console.log();
  }

  // Get exchange orders
  console.log("=".repeat(60));
  console.log("EXCHANGE ORDERS:");
  const openOrders = await client.getOpenOrders("ASTERUSDT");

  if (openOrders.length === 0) {
    console.log("No open ASTERUSDT orders on exchange\n");
  } else {
    console.log(`Total: ${openOrders.length} orders\n`);

    for (const order of openOrders) {
      console.log(`📋 Order ${order.orderId}:`);
      console.log(`   Type: ${order.type}`);
      console.log(`   Side: ${order.side}`);
      console.log(`   Position Side: ${order.positionSide || "N/A"}`);
      console.log(`   Price: ${order.stopPrice || order.price}`);
      console.log(`   Quantity: ${order.origQty || "N/A"}`);

      // Check if this order ID matches any DB position
      const matchingDbPos = dbPositions.find(pos =>
        pos.takeProfitOrderId === order.orderId.toString() ||
        pos.stopLossOrderId === order.orderId.toString()
      );

      if (matchingDbPos) {
        console.log(`   ✅ Linked to DB position: ${matchingDbPos.side}`);
      } else {
        console.log(`   ⚠️  NOT linked to any DB position (orphaned)`);
      }
      console.log();
    }
  }

  // Cross-check: DB order IDs that don't exist on exchange
  console.log("=".repeat(60));
  console.log("CHECKING DB ORDER IDs AGAINST EXCHANGE:");

  for (const pos of dbPositions) {
    console.log(`\n${pos.side} position:`);

    if (pos.takeProfitOrderId) {
      const tpExists = openOrders.find(o => o.orderId.toString() === pos.takeProfitOrderId);
      if (tpExists) {
        console.log(`   ✅ TP Order ${pos.takeProfitOrderId} exists on exchange`);
      } else {
        console.log(`   ❌ TP Order ${pos.takeProfitOrderId} NOT FOUND on exchange (stale DB reference)`);
      }
    } else {
      console.log(`   ⚠️  No TP Order ID in database`);
    }

    if (pos.stopLossOrderId) {
      const slExists = openOrders.find(o => o.orderId.toString() === pos.stopLossOrderId);
      if (slExists) {
        console.log(`   ✅ SL Order ${pos.stopLossOrderId} exists on exchange`);
      } else {
        console.log(`   ❌ SL Order ${pos.stopLossOrderId} NOT FOUND on exchange (stale DB reference)`);
      }
    } else {
      console.log(`   ⚠️  No SL Order ID in database`);
    }
  }

  process.exit(0);
}

checkAsterPositions().catch((error) => {
  console.error("❌ Error:", error);
  process.exit(1);
});
