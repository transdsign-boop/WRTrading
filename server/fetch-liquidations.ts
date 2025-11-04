import { db } from "./db";
import { liquidationEvents } from "@shared/schema";
import { AsterClient } from "./aster-client";
import { storage } from "./storage";

async function clearAndFetchLiquidations() {
  console.log("🗑️  Clearing existing liquidations...");

  // Clear all liquidations from database
  try {
    await db.delete(liquidationEvents);
    console.log("✓ Cleared all liquidations");
  } catch (error) {
    console.error("Error clearing liquidations:", error);
  }

  // Get API credentials
  console.log("\n🔑 Loading API credentials...");
  const credentials = await storage.getApiCredentials();

  if (credentials.length === 0) {
    console.error("❌ No API credentials found. Please add credentials first.");
    process.exit(1);
  }

  const activeCredential = credentials.find(c => c.isActive) || credentials[0];
  console.log(`✓ Using credential: ${activeCredential.name}`);

  // Initialize Aster client
  const client = new AsterClient({
    apiKey: activeCredential.apiKey,
    apiSecret: activeCredential.apiSecret,
  });

  // Fetch historical liquidations
  console.log("\n📥 Fetching liquidations from Aster DEX...");

  try {
    // Try different time ranges to get historical data
    const now = Date.now();
    const oneDayAgo = now - (24 * 60 * 60 * 1000);
    const sevenDaysAgo = now - (7 * 24 * 60 * 60 * 1000);

    console.log("Trying last 24 hours...");
    let liquidations = await client.getHistoricalLiquidations({
      limit: 100,
      startTime: oneDayAgo,
      endTime: now,
    });

    if (liquidations.length === 0) {
      console.log("No liquidations in last 24 hours, trying last 7 days...");
      liquidations = await client.getHistoricalLiquidations({
        limit: 100,
        startTime: sevenDaysAgo,
        endTime: now,
      });
    }

    if (liquidations.length === 0) {
      console.log("No liquidations in last 7 days, trying without time filter...");
      liquidations = await client.getHistoricalLiquidations({ limit: 100 });
    }

    console.log(`✓ Received ${liquidations.length} liquidations from API`);

    if (liquidations.length === 0) {
      console.log("\n⚠️  No liquidations found in Aster DEX API.");
      console.log("\nThis is actually NORMAL and means:");
      console.log("  ✓ The market is currently stable");
      console.log("  ✓ No traders have been liquidated recently");
      console.log("  ✓ Liquidations only occur during high volatility");

      console.log("\n💡 Options:");
      console.log("  1. Wait for market volatility (liquidations happen during big price moves)");
      console.log("  2. Use the mock data feature in the app to see how the UI works");
      console.log("  3. The WebSocket will capture liquidations in real-time when they occur");

      process.exit(0);
    }

    // Store in database
    console.log("\n💾 Storing liquidations in database...");
    let stored = 0;

    for (const liq of liquidations) {
      try {
        await storage.createLiquidationEvent({
          pair: liq.symbol,
          side: liq.side,
          amount: liq.originalQuantity,
          price: liq.averagePrice || liq.price,
          exchange: "aster",
        });
        stored++;
      } catch (error: any) {
        if (!error.message?.includes("duplicate")) {
          console.error(`Error storing liquidation:`, error.message);
        }
      }
    }

    console.log(`✓ Stored ${stored} liquidations in database`);

    // Show sample
    if (liquidations.length > 0) {
      console.log("\n📊 Sample liquidation:");
      console.log(JSON.stringify(liquidations[0], null, 2));
    }

    console.log("\n✅ Done! Refresh your browser to see the liquidations.");

  } catch (error: any) {
    console.error("\n❌ Error fetching liquidations:", error.message);
    console.error("\nFull error:", error);
    process.exit(1);
  }

  process.exit(0);
}

// Run the script
clearAndFetchLiquidations().catch(error => {
  console.error("Fatal error:", error);
  process.exit(1);
});
