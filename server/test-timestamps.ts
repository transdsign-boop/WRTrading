import { storage } from "./storage";

async function testTimestamps() {
  console.log("Testing timestamp preservation...\n");

  // Get current liquidations
  const existing = await storage.getLiquidationEvents(5);
  console.log("Existing liquidations:");
  existing.forEach(liq => {
    console.log(`  ${liq.id}: ${liq.pair} - ${liq.timestamp}`);
  });

  // Test creating a liquidation with a custom timestamp
  const historicalDate = new Date("2025-10-16T04:46:20.271Z");
  console.log(`\nCreating liquidation with historical timestamp: ${historicalDate.toISOString()}`);

  const created = await storage.createLiquidationEvent({
    pair: "BTC-PERP",
    side: "long",
    amount: "1.5",
    price: "50000",
    exchange: "aster",
    timestamp: historicalDate,
  });

  console.log(`\nCreated liquidation:`);
  console.log(`  ID: ${created.id}`);
  console.log(`  Timestamp passed: ${historicalDate.toISOString()}`);
  console.log(`  Timestamp stored: ${created.timestamp.toISOString()}`);
  console.log(`  Match: ${created.timestamp.getTime() === historicalDate.getTime()}`);

  process.exit(0);
}

testTimestamps().catch(error => {
  console.error("Error:", error);
  process.exit(1);
});
