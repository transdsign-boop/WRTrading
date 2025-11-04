import { storage } from "./storage";

async function checkTimestamps() {
  const liquidations = await storage.getLiquidationEvents(10);
  console.log("\nCurrent liquidations in database:");
  console.log("=".repeat(60));

  if (liquidations.length === 0) {
    console.log("No liquidations found in database yet.");
  } else {
    liquidations.forEach(liq => {
      const date = new Date(liq.timestamp);
      console.log(`${liq.pair.padEnd(12)} | ${date.toLocaleDateString().padEnd(12)} | ${date.toLocaleTimeString()}`);
    });

    console.log("=".repeat(60));
    console.log(`Total: ${liquidations.length} records`);

    // Check if we have any October dates (historical)
    const octoberCount = liquidations.filter(l => {
      const month = new Date(l.timestamp).getMonth();
      return month === 9; // October is month 9 (0-indexed)
    }).length;

    console.log(`\nOctober 2025 records: ${octoberCount}`);
    console.log(`November 2025 records: ${liquidations.length - octoberCount}`);
  }

  process.exit(0);
}

checkTimestamps().catch(error => {
  console.error("Error:", error);
  process.exit(1);
});
