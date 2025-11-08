import { db } from "./db";
import { apiCredentials, positions } from "@shared/schema";
import { eq, and } from "drizzle-orm";
import { AsterClient } from "./aster-client";

async function diagnoseTpSlOrders() {
  console.log("🔍 TP/SL ORDER PLACEMENT DIAGNOSTIC\n");
  console.log("=".repeat(70));

  // Get MPI3TRST credential
  const credentials = await db
    .select()
    .from(apiCredentials)
    .where(eq(apiCredentials.name, "MPI3"));

  if (credentials.length === 0) {
    console.log("❌ MPI3 credential not found!");
    return;
  }

  const credential = credentials[0];
  console.log(`\n📌 Credential: ${credential.name}`);
  console.log(`   ID: ${credential.id}`);
  console.log(`   Active: ${credential.isActive ? "✅ YES" : "⚠️  NO"}`);

  // Get open positions for this credential
  const openPositions = await db
    .select()
    .from(positions)
    .where(
      and(
        eq(positions.credentialId, credential.id),
        eq(positions.status, "OPEN")
      )
    );

  console.log(`\n📊 Open Positions: ${openPositions.length}`);

  if (openPositions.length === 0) {
    console.log("   ℹ️  No open positions to check");
    console.log("\n💡 RECOMMENDATION:");
    console.log("   Wait for a trade signal and position to open, then:");
    console.log("   1. Check if entry order executes");
    console.log("   2. Check if TP/SL orders are placed within 30 seconds");
    console.log("   3. Monitor error logs for any failures");
    return;
  }

  // Check each position
  const client = new AsterClient(credential);

  for (const position of openPositions) {
    console.log(`\n${"─".repeat(70)}`);
    console.log(`\n🎯 Position: ${position.symbol} ${position.side}`);
    console.log(`   Position ID: ${position.id}`);
    console.log(`   Entry Price: $${position.entryPrice}`);
    console.log(`   Current Size: ${position.currentSize}`);
    console.log(`   Leverage: ${position.leverage}x`);
    console.log(`   Created: ${new Date(position.createdAt).toLocaleString()}`);

    // Check database TP/SL order IDs
    console.log(`\n   📋 Database TP/SL Order IDs:`);
    console.log(`   TP Order ID: ${position.takeProfitOrderId || "❌ MISSING"}`);
    console.log(`   SL Order ID: ${position.stopLossOrderId || "❌ MISSING"}`);
    console.log(`   TP Price: $${position.takeProfitPrice}`);
    console.log(`   SL Price: $${position.stopLossPrice}`);

    try {
      // Check exchange for open orders
      console.log(`\n   🔍 Checking Exchange for ${position.symbol}...`);
      const exchangeOrders = await client.getOpenOrders(position.symbol);

      // Filter for TP/SL orders
      const tpSlOrders = exchangeOrders.filter((order: any) => {
        const isTpSlType =
          order.type === "TAKE_PROFIT" ||
          order.type === "STOP_MARKET" ||
          order.type === "STOP" ||
          (order.type === "LIMIT" &&
            ((order as any).reduceOnly === true ||
              (order.positionSide && order.positionSide !== "BOTH")));

        // In hedge mode, match position side
        if (order.positionSide && order.positionSide !== "BOTH") {
          return isTpSlType && order.positionSide === position.side;
        }

        return isTpSlType;
      });

      const tpOrders = tpSlOrders.filter(
        (order: any) =>
          order.type === "TAKE_PROFIT" ||
          (order.type === "LIMIT" &&
            ((order as any).reduceOnly === true ||
              (order.positionSide && order.positionSide !== "BOTH")))
      );

      const slOrders = tpSlOrders.filter(
        (order: any) => order.type === "STOP_MARKET" || order.type === "STOP"
      );

      console.log(`   Found ${tpOrders.length} TP orders on exchange`);
      console.log(`   Found ${slOrders.length} SL orders on exchange`);

      // Expected: 1 TP and 1 SL
      if (tpOrders.length === 0 && slOrders.length === 0) {
        console.log(`\n   ❌ PROBLEM: No TP/SL orders on exchange!`);
        console.log(`   This means:`);
        console.log(`   - Orders were never placed`);
        console.log(`   - OR orders were canceled`);
        console.log(`   - OR position monitor cleanup removed them`);
      } else if (tpOrders.length !== 1 || slOrders.length !== 1) {
        console.log(`\n   ⚠️  WARNING: Incorrect number of TP/SL orders`);
        console.log(`   Expected: 1 TP, 1 SL`);
        console.log(`   Found: ${tpOrders.length} TP, ${slOrders.length} SL`);

        if (tpOrders.length > 1 || slOrders.length > 1) {
          console.log(`   - Position monitor should clean up duplicates`);
        }
      } else {
        console.log(`\n   ✅ GOOD: Correct TP/SL orders on exchange`);
      }

      // Show order details
      if (tpOrders.length > 0) {
        console.log(`\n   📄 TP Orders:`);
        for (const order of tpOrders) {
          console.log(`      Order ID: ${order.orderId}`);
          console.log(`      Type: ${order.type}`);
          console.log(`      Price: $${order.price || order.stopPrice}`);
          console.log(`      Quantity: ${order.origQty}`);
          console.log(`      Position Side: ${order.positionSide || "N/A"}`);
        }
      }

      if (slOrders.length > 0) {
        console.log(`\n   📄 SL Orders:`);
        for (const order of slOrders) {
          console.log(`      Order ID: ${order.orderId}`);
          console.log(`      Type: ${order.type}`);
          console.log(`      Stop Price: $${order.stopPrice}`);
          console.log(`      Quantity: ${order.origQty}`);
          console.log(`      Position Side: ${order.positionSide || "N/A"}`);
        }
      }

      // Check if exchange position exists
      console.log(`\n   🔍 Checking Exchange Position...`);
      const exchangePositions = await client.getPositions();
      const exchangePos = exchangePositions.find((p: any) => {
        const size = parseFloat(p.positionAmt);
        if (Math.abs(size) < 0.0001) return false;

        const exchangeSide = size > 0 ? "LONG" : "SHORT";
        return p.symbol === position.symbol && exchangeSide === position.side;
      });

      if (!exchangePos) {
        console.log(`   ❌ Position NOT found on exchange!`);
        console.log(`   Database is stale - position was closed`);
      } else {
        const size = Math.abs(parseFloat(exchangePos.positionAmt));
        console.log(`   ✅ Position exists on exchange`);
        console.log(`      Size: ${size}`);
        console.log(`      Entry Price: $${exchangePos.entryPrice}`);
        console.log(`      Mark Price: $${exchangePos.markPrice}`);
        console.log(`      Liquidation Price: $${exchangePos.liquidationPrice}`);
      }
    } catch (error: any) {
      console.error(`   ❌ Error checking exchange:`, error.message);
    }
  }

  console.log(`\n${"=".repeat(70)}`);
  console.log(`\n💡 TROUBLESHOOTING GUIDE:`);
  console.log(`\n1. If TP/SL orders are MISSING:`);
  console.log(`   - Check error logs for order placement failures`);
  console.log(`   - Verify position monitor is running`);
  console.log(`   - Check that position size is above minimum`);
  console.log(`   - Ensure account has permissions to place orders`);

  console.log(`\n2. If TP/SL orders have WRONG COUNT:`);
  console.log(`   - Position monitor should auto-fix within 30 seconds`);
  console.log(`   - Check cleanupOrphanedOrders() is running`);
  console.log(`   - Manual fix: Close and reopen position`);

  console.log(`\n3. Position Monitor Intervals:`);
  console.log(`   - Position checks: Every 5 seconds`);
  console.log(`   - TP/SL updates: Every 30 seconds`);
  console.log(`   - Orphaned cleanup: Every 30 seconds`);

  console.log(`\n4. Next Steps:`);
  console.log(`   - Monitor console logs for position monitor activity`);
  console.log(`   - Check /api/trading/error-logs endpoint`);
  console.log(`   - Try manual TP/SL fix: POST /api/trading/positions/ensure-tpsl`);

  console.log(`\n${"=".repeat(70)}\n`);
}

diagnoseTpSlOrders()
  .then(() => {
    console.log("✅ Diagnostic complete!\n");
    process.exit(0);
  })
  .catch((error) => {
    console.error("\n❌ Error:", error);
    process.exit(1);
  });
