import { storage } from "./storage";

async function testApiAccount() {
  const credentials = await storage.getApiCredentials();

  console.log("Credentials returned from storage:");
  for (const cred of credentials) {
    console.log(`\n${cred.name}:`);
    console.log(`  ID: ${cred.id}`);
    console.log(`  initialBalance: ${cred.initialBalance}`);
    console.log(`  initialBalance type: ${typeof cred.initialBalance}`);
    console.log(`  Has initialBalance: ${!!cred.initialBalance}`);
  }
}

testApiAccount()
  .then(() => process.exit(0))
  .catch(console.error);
