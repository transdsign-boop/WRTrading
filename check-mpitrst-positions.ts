import { AsterClient } from "./server/aster-client";
import { storage } from "./server/storage";

async function checkPositions() {
  console.log("🔍 Checking MPI TRST positions...\n");

  const credentialId = "21e7b4db-ce09-4064-8fa5-ebd3ed39d75d";
  const credential = await storage.getApiCredential(credentialId);

  if (!credential) {
    console.error("❌ MPI TRST credential not found");
    process.exit(1);
  }

  const client = new AsterClient({
    apiKey: credential.apiKey,
    apiSecret: credential.apiSecret,
  });

  const positions = await client.getPositions();
  const openPositions = positions.filter(p => parseFloat(p.positionAmt) !== 0);

  console.log(`Found ${openPositions.length} open positions:\n`);

  openPositions.forEach(pos => {
    const size = parseFloat(pos.positionAmt);
    const side = size > 0 ? "LONG" : "SHORT";
    console.log(`  ${pos.symbol} ${side} - Leverage: ${pos.leverage}X, Size: ${Math.abs(size)}`);
  });

  const needsFix = openPositions.filter(p => parseInt(p.leverage) === 20);

  if (needsFix.length > 0) {
    console.log(`\n⚠️  ${needsFix.length} positions with 20X leverage need to be fixed:\n`);
    needsFix.forEach(pos => {
      const size = parseFloat(pos.positionAmt);
      const side = size > 0 ? "LONG" : "SHORT";
      console.log(`  ${pos.symbol} ${side}`);
    });
  } else {
    console.log("\n✅ All positions already have 10X leverage!");
  }
}

checkPositions().catch(console.error);
