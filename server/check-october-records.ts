import { storage } from "./storage";

async function checkOctoberRecords() {
  // Get all liquidations
  const all = await storage.getLiquidationEvents();
  console.log(`\nTotal liquidations in database: ${all.length}`);

  // Filter for October 2025
  const october = all.filter(l => {
    const date = new Date(l.timestamp);
    return date.getFullYear() === 2025 && date.getMonth() === 9; // October is month 9
  });

  console.log(`October 2025 liquidations: ${october.length}\n`);

  if (october.length > 0) {
    console.log("Sample October records:");
    october.slice(0, 5).forEach(liq => {
      const date = new Date(liq.timestamp);
      console.log(`  ${liq.pair}: ${date.toISOString()}`);
    });
  }

  // Also check for the specific record from the JSON
  const asterOctober = all.filter(l =>
    l.pair === "ASTERUSDT" &&
    new Date(l.timestamp).toISOString().startsWith("2025-10-16")
  );

  console.log(`\nASTERUSDT liquidations from Oct 16: ${asterOctober.length}`);
  if (asterOctober.length > 0) {
    asterOctober.slice(0, 2).forEach(liq => {
      console.log(`  ${new Date(liq.timestamp).toISOString()} - ${liq.amount} @ ${liq.price}`);
    });
  }

  process.exit(0);
}

checkOctoberRecords().catch(error => {
  console.error("Error:", error);
  process.exit(1);
});
