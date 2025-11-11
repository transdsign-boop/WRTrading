import { AsterClient } from "./aster-client";
import { DbStorage } from "./db-storage";

const storage = new DbStorage();

async function backfillSnapshots() {
  console.log("🔄 Backfilling balance snapshots from exchange income history...\n");

  try {
    const credentials = await storage.getApiCredentials();

    for (const credential of credentials) {
      console.log(`\n📊 Processing ${credential.name}...`);

      const client = new AsterClient(credential);
      const initialBalance = credential.initialBalance ? parseFloat(credential.initialBalance) : 0;
      const credentialCreatedTime = new Date(credential.createdAt).getTime();

      // Get all income history from exchange
      const incomeHistory = await client.getIncomeHistory({
        startTime: credentialCreatedTime,
        limit: 1000
      });

      // Filter out TRANSFER events (deposits/withdrawals)
      const filteredIncome = incomeHistory.filter(income => income.incomeType !== "TRANSFER");

      // Sort by time
      const sortedIncome = filteredIncome.sort((a, b) => a.time - b.time);

      console.log(`  Found ${sortedIncome.length} income events`);

      // Group income by hour and calculate cumulative balance
      const hourlyBalances = new Map<number, number>();
      let cumulativeIncome = 0;

      for (const income of sortedIncome) {
        cumulativeIncome += parseFloat(income.income);
        const hourTimestamp = Math.floor(income.time / (60 * 60 * 1000)) * (60 * 60 * 1000);
        hourlyBalances.set(hourTimestamp, initialBalance + cumulativeIncome);
      }

      console.log(`  Created ${hourlyBalances.size} hourly snapshots`);

      // Insert snapshots into database
      let insertedCount = 0;
      for (const [timestamp, balance] of Array.from(hourlyBalances.entries()).sort((a, b) => a[0] - b[0])) {
        try {
          await storage.saveBalanceSnapshot({
            credentialId: credential.id,
            balance: balance.toString(),
            timestamp: new Date(timestamp),
          });
          insertedCount++;
        } catch (error: any) {
          // Skip duplicates (if snapshot already exists)
          if (!error.message?.includes('duplicate')) {
            console.error(`  ❌ Error inserting snapshot:`, error.message);
          }
        }
      }

      console.log(`  ✅ Inserted ${insertedCount} snapshots for ${credential.name}`);
    }

    console.log("\n✅ Backfill completed successfully!");

  } catch (error: any) {
    console.error("❌ Backfill failed:", error.message);
    throw error;
  }
}

backfillSnapshots()
  .then(() => {
    console.log("\n✅ Done!\n");
    process.exit(0);
  })
  .catch((error) => {
    console.error("Error:", error);
    process.exit(1);
  });
