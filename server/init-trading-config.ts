import { db } from "./db";
import { tradingConfig, apiCredentials } from "@shared/schema";

async function initializeTradingConfig() {
  console.log("Initializing default trading configuration...");

  try {
    // Get first credential
    const creds = await db.select().from(apiCredentials).limit(1);
    if (creds.length === 0) {
      console.error("❌ No API credentials found. Please add credentials first.");
      process.exit(1);
    }

    const credentialId = creds[0].id;

    // Check if config already exists
    const existing = await db.select().from(tradingConfig).limit(1);

    if (existing.length > 0) {
      console.log("✓ Trading config already exists");
      return;
    }

    // Insert default config
    const result = await db
      .insert(tradingConfig)
      .values({
        credentialId,
        enabled: false,
        maxConcurrentPositions: 5,
        maxCapitalPerAssetPercent: "25",
      })
      .returning();

    console.log("✓ Default trading config initialized:", result[0]);
  } catch (error) {
    console.error("Error initializing trading config:", error);
    throw error;
  }
}

initializeTradingConfig()
  .then(() => {
    console.log("Done!");
    process.exit(0);
  })
  .catch((error) => {
    console.error("Failed:", error);
    process.exit(1);
  });
