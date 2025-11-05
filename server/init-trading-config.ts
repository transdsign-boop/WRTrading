import { db } from "./db";
import { tradingConfig } from "@shared/schema";

async function initializeTradingConfig() {
  console.log("Initializing default trading configuration...");

  try {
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
        enabled: false,
        maxConcurrentPositions: 5,
        maxCapitalPerAssetPercent: "25",
        emergencyStopLossPercent: "10",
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
