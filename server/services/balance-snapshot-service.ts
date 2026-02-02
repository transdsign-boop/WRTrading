import { BybitClient } from "../bybit-client";
import { DbStorage } from "../db-storage";

export class BalanceSnapshotService {
  private storage: DbStorage;
  private intervalId: NodeJS.Timeout | null = null;
  private snapshotInterval = 24 * 60 * 60 * 1000; // 24 hours in milliseconds

  constructor(storage: DbStorage) {
    this.storage = storage;
  }

  /**
   * Start taking periodic balance snapshots for all active credentials
   */
  async start() {
    console.log("📸 Starting balance snapshot service (interval: 24 hours)");

    // Take initial snapshot
    await this.takeSnapshots();

    // Schedule periodic snapshots
    this.intervalId = setInterval(async () => {
      await this.takeSnapshots();
    }, this.snapshotInterval);
  }

  /**
   * Stop the snapshot service
   */
  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
      console.log("📸 Balance snapshot service stopped");
    }
  }

  /**
   * Take a balance snapshot for all active credentials
   */
  private async takeSnapshots() {
    try {
      const credentials = await this.storage.getApiCredentials();
      const activeCredentials = credentials.filter(c => c.isActive);

      if (activeCredentials.length === 0) {
        return;
      }

      console.log(`📸 Taking balance snapshots for ${activeCredentials.length} credential(s)...`);

      for (const credential of activeCredentials) {
        try {
          const client = new BybitClient({
            apiKey: credential.apiKey,
            apiSecret: credential.apiSecret,
            demo: credential.demo ?? false,
            testnet: credential.testnet ?? false,
          });
          const accountInfo = await client.getAccountInfo();

          // Save snapshot with total balance (wallet + unrealized P&L)
          const balance = parseFloat(accountInfo.totalMarginBalance);

          await this.storage.saveBalanceSnapshot({
            credentialId: credential.id,
            balance: balance.toString(),
          });

          console.log(`  ✅ Snapshot saved for ${credential.name}: $${balance.toFixed(2)}`);
        } catch (error: any) {
          console.error(`  ❌ Failed to snapshot ${credential.name}:`, error.message);
        }
      }
    } catch (error: any) {
      console.error("❌ Error taking balance snapshots:", error.message);
    }
  }

  /**
   * Take a snapshot immediately for a specific credential
   */
  async takeSnapshotForCredential(credentialId: string): Promise<void> {
    try {
      const credential = await this.storage.getApiCredential(credentialId);
      if (!credential) {
        throw new Error(`Credential ${credentialId} not found`);
      }

      const client = new BybitClient({
        apiKey: credential.apiKey,
        apiSecret: credential.apiSecret,
        demo: credential.demo ?? false,
        testnet: credential.testnet ?? false,
      });
      const accountInfo = await client.getAccountInfo();
      const balance = parseFloat(accountInfo.totalMarginBalance);

      await this.storage.saveBalanceSnapshot({
        credentialId: credential.id,
        balance: balance.toString(),
      });

      console.log(`📸 Snapshot saved for ${credential.name}: $${balance.toFixed(2)}`);
    } catch (error: any) {
      console.error(`❌ Failed to take snapshot for credential ${credentialId}:`, error.message);
      throw error;
    }
  }
}
