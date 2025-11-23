import { AsterClient } from "./aster-client";
import { storage } from "./storage";

async function fetchExchangeTrades() {
  // Get active credentials
  const creds = await storage.getApiCredentials();
  const activeCred = creds.find(c => c.isActive);

  if (!activeCred) {
    console.log("No active credentials");
    return;
  }

  const client = new AsterClient(activeCred);

  // Position created at 2025-11-23T16:58:08.440Z
  // Closed at 2025-11-23T17:01:12.698Z
  const startTime = new Date("2025-11-23T16:55:00Z").getTime();
  const endTime = new Date("2025-11-23T17:05:00Z").getTime();

  console.log("Fetching HYPE trades from exchange...\n");

  const trades = await client.getUserTrades({
    symbol: "HYPEUSDT",
    startTime,
    endTime,
    limit: 100
  });

  console.log(`Found ${trades.length} trades:\n`);

  for (const t of trades) {
    console.log(`Order ID: ${t.orderId}`);
    console.log(`Side: ${t.side}, Price: ${t.price}, Qty: ${t.qty}`);
    console.log(`Commission: ${t.commission} ${t.commissionAsset}`);
    console.log(`Realized PnL: ${t.realizedPnl}`);
    console.log(`Time: ${new Date(t.time).toISOString()}`);
    console.log("---");
  }
}

fetchExchangeTrades()
  .then(() => process.exit(0))
  .catch(e => {
    console.error(e);
    process.exit(1);
  });
