import { readFileSync } from "fs";
import { storage } from "./storage";
import { db } from "./db";
import { liquidationEvents } from "@shared/schema";

interface JsonLiquidation {
  id: string;
  symbol: string;
  side: string;
  size: string;
  price: string;
  value: string;
  timestamp: string;
  event_timestamp: string;
  exchange: string;
}

async function importLiquidations() {
  console.log("📥 Starting liquidation import...\n");

  // Read JSON file
  console.log("Reading liquidations.json...");
  const fileContent = readFileSync("./liquidations.json", "utf-8");
  const liquidations: JsonLiquidation[] = JSON.parse(fileContent);

  console.log(`✓ Found ${liquidations.length.toLocaleString()} liquidations\n`);

  // Clear existing liquidations
  console.log("🗑️  Clearing existing liquidations from database...");
  await db.delete(liquidationEvents);
  console.log("✓ Database cleared\n");

  // Import liquidations in batches using bulk insert
  console.log("💾 Importing liquidations...");
  const batchSize = 1000; // Much larger batches for speed

  for (let i = 0; i < liquidations.length; i += batchSize) {
    const batch = liquidations.slice(i, i + batchSize);

    // Prepare batch of records
    const records = batch.map(liq => ({
      pair: liq.symbol,
      side: liq.side,
      amount: liq.size,
      price: liq.price,
      exchange: liq.exchange,
      timestamp: new Date(liq.timestamp),
    }));

    // Bulk insert entire batch at once (much faster!)
    await db.insert(liquidationEvents).values(records);

    // Progress update
    const progress = Math.min(i + batchSize, liquidations.length);
    const percentage = ((progress / liquidations.length) * 100).toFixed(1);
    process.stdout.write(`\rProgress: ${progress.toLocaleString()}/${liquidations.length.toLocaleString()} (${percentage}%)`);
  }

  const imported = liquidations.length;

  console.log("\n");
  console.log("✅ Import complete!");
  console.log(`   Imported: ${imported.toLocaleString()} liquidations`);

  // Show date range
  const timestamps = liquidations.map(l => new Date(l.timestamp)).sort((a, b) => a.getTime() - b.getTime());
  const oldest = timestamps[0];
  const newest = timestamps[timestamps.length - 1];

  console.log(`\n📊 Date Range:`);
  console.log(`   Oldest: ${oldest.toLocaleString()}`);
  console.log(`   Newest: ${newest.toLocaleString()}`);

  // Show symbol breakdown
  const symbols = new Map<string, number>();
  liquidations.forEach(l => {
    symbols.set(l.symbol, (symbols.get(l.symbol) || 0) + 1);
  });

  console.log(`\n🔝 Top 10 Symbols:`);
  Array.from(symbols.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .forEach(([symbol, count], index) => {
      console.log(`   ${index + 1}. ${symbol}: ${count.toLocaleString()} liquidations`);
    });

  console.log("\n✅ Done! Refresh your browser to see the liquidations.");

  process.exit(0);
}

importLiquidations().catch(error => {
  console.error("\n❌ Error importing liquidations:", error);
  process.exit(1);
});
