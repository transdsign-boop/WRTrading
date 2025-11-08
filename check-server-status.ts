async function checkServerStatus() {
  console.log("🔍 Checking server status via API...\n");

  try {
    const response = await fetch("http://localhost:5000/api/trading/status");
    const data = await response.json();

    console.log("Trading Engines Status:\n");
    data.forEach((engine: any) => {
      console.log(`${engine.credentialName}:`);
      console.log(`  Credential ID: ${engine.credentialId}`);
      console.log(`  Is Running: ${engine.isRunning ? '✅' : '❌'}`);
      console.log(`  Trading Enabled: ${engine.tradingEnabled ? '✅' : '❌'}`);
      console.log(`  Open Positions: ${engine.engineStatus.openPositions}`);
      console.log();
    });

    console.log(`Total engines: ${data.length}`);
    console.log(`Expected: 2 (MPI3 and MPI TRST)\n`);

    if (data.length < 2) {
      console.log("❌ PROBLEM: Missing engine! One failed to initialize.");
      console.log("   Check your Replit console for initialization errors.");
    }
  } catch (error: any) {
    console.error("❌ Failed to connect to server:", error.message);
  }
}

checkServerStatus().catch(console.error);
