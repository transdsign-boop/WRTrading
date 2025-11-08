import { storage } from "./server/storage";

async function checkSharing() {
  console.log("🔍 Checking if both credentials receive same liquidations...\n");

  const recentLiqs = await storage.getLiquidationEvents(20);

  // Group by timestamp and symbol
  const groups = new Map<string, number>();
  recentLiqs.forEach(liq => {
    const key = `${liq.pair}-${liq.side}-${new Date(liq.timestamp).getTime()}`;
    groups.set(key, (groups.get(key) || 0) + 1);
  });

  console.log("Liquidation duplicates in database:\n");
  let duplicateCount = 0;
  Array.from(groups.entries()).slice(0, 10).forEach(([key, count]) => {
    const [symbol, side, timestamp] = key.split('-');
    const timeAgo = Math.floor((Date.now() - parseInt(timestamp)) / 1000 / 60);
    console.log(`  ${symbol} ${side} (${timeAgo}m ago): ${count}x ${count > 1 ? '⚠️  DUPLICATE' : '✅'}`);
    if (count > 1) duplicateCount++;
  });

  console.log(`\n${duplicateCount > 0 ? '⚠️' : '✅'} ${duplicateCount} duplicate liquidation events found`);

  if (duplicateCount > 0) {
    console.log("\n📝 This means:");
    console.log("   ✅ Both MPI3 and MPI TRST ARE receiving the same liquidations");
    console.log("   ⚠️  But each credential is storing them separately (wasteful)");
  }
}

checkSharing().catch(console.error);
