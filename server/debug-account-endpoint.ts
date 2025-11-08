import { storage } from "./storage";
import { AsterClient } from "./aster-client";

async function debugAccountEndpoint() {
  const credentialId = "21e7b4db-ce09-4064-8fa5-ebd3ed39d75d";

  console.log("Testing /api/account logic for MPI TRST\n");

  const credentials = await storage.getApiCredentials();
  console.log(`1. Total credentials: ${credentials.length}`);

  const targetCredential = credentials.find(c => c.id === credentialId);
  console.log(`2. Found credential: ${targetCredential?.name}`);
  console.log(`3. initialBalance from DB: ${targetCredential?.initialBalance}`);
  console.log(`4. Type: ${typeof targetCredential?.initialBalance}`);
  console.log(`5. Truthy check: ${!!targetCredential?.initialBalance}`);

  const asterClient = new AsterClient(targetCredential!);
  const accountInfo = await asterClient.getAccountInfo();
  const currentBalance = parseFloat(accountInfo.totalWalletBalance);

  console.log(`6. Current balance: ${currentBalance}`);

  let profitPercentage = 0;
  let initialBalance: number | null = null;

  console.log(`\n7. Checking if (targetCredential?.initialBalance)...`);
  if (targetCredential?.initialBalance) {
    console.log("   ✅ YES - initialBalance exists");
    initialBalance = parseFloat(targetCredential.initialBalance);
    profitPercentage = ((currentBalance - initialBalance) / initialBalance) * 100;
    console.log(`   initialBalance parsed: ${initialBalance}`);
    console.log(`   profitPercentage: ${profitPercentage}`);
  } else {
    console.log("   ❌ NO - initialBalance is falsy");
    console.log(`   Value was: ${targetCredential?.initialBalance}`);
  }

  console.log(`\n8. Final values for response:`);
  console.log(`   initialBalance: ${initialBalance}`);
  console.log(`   initialBalance?.toString(): ${initialBalance?.toString()}`);
  console.log(`   profitPercentage: ${profitPercentage}`);
}

debugAccountEndpoint()
  .then(() => process.exit(0))
  .catch(console.error);
