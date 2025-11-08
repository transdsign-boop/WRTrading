import { db } from "./db";
import { apiCredentials } from "@shared/schema";

async function checkEngineStatus() {
  console.log("🔍 CHECKING TRADING ENGINE STATUS\n");

  const credentials = await db.select().from(apiCredentials);

  console.log("📋 API Credentials:");
  for (const cred of credentials) {
    console.log(`\n   ${cred.name}:`);
    console.log(`   - ID: ${cred.id}`);
    console.log(`   - Active: ${cred.isActive ? "✅ YES" : "⚠️  NO"}`);
  }

  console.log("\n\n💡 TO START TRADING:");
  console.log("\n1. In the UI, select the credential from the dropdown");
  console.log("2. Click 'Start Trading' button in the top nav");
  console.log("3. Verify the status shows 'ACTIVE' (green)");
  console.log("\n   OR");
  console.log("\n1. Use API to start:");

  for (const cred of credentials) {
    console.log(`\n   MPI TRST:`);
    console.log(`   curl -X POST "http://localhost:5000/api/trading/${cred.id}/start"`);
  }

  console.log("\n\n📌 IMPORTANT:");
  console.log("- Trading engine must be STARTED (via button or API)");
  console.log("- Trading config must be ENABLED (in settings)");
  console.log("- Both conditions must be true for bot to trade");
}

checkEngineStatus()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Error:", error);
    process.exit(1);
  });
