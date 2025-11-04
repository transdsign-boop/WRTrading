import WebSocket from "ws";

console.log("Connecting to Aster DEX liquidation stream...");
const ws = new WebSocket("wss://fstream.asterdex.com/stream?streams=!forceOrder@arr");

ws.on("open", () => {
  console.log("✅ Connected to Aster DEX liquidation stream");
});

ws.on("message", (data: Buffer) => {
  const timestamp = new Date().toISOString();
  console.log(`\n[${timestamp}] 📨 Received message:`);
  console.log(data.toString());

  try {
    const parsed = JSON.parse(data.toString());
    console.log("Parsed:", JSON.stringify(parsed, null, 2));
  } catch (err) {
    console.log("Failed to parse:", err);
  }
});

ws.on("error", (error) => {
  console.error("❌ WebSocket error:", error);
});

ws.on("close", () => {
  console.log("🔌 Disconnected from stream");
});

ws.on("ping", () => {
  console.log("🏓 Received ping from server");
});

// Keep alive for 60 seconds
setTimeout(() => {
  console.log("\n⏱️  60 seconds elapsed, closing connection...");
  ws.close();
  process.exit(0);
}, 60000);

console.log("Listening for liquidations for 60 seconds...");
