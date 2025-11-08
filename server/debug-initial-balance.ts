import { db } from "./db";
import { apiCredentials } from "@shared/schema";

async function debugInitialBalance() {
  console.log("🔍 CHECKING INITIAL BALANCE VALUES\n");

  const credentials = await db.select().from(apiCredentials);

  for (const cred of credentials) {
    console.log(`📌 ${cred.name} (${cred.id})`);
    console.log(`   Initial Balance: ${cred.initialBalance || "NOT SET"}`);
    console.log(`   Active: ${cred.isActive ? "Yes" : "No"}`);
    console.log("");
  }
}

debugInitialBalance()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Error:", error);
    process.exit(1);
  });
