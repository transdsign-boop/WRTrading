import { storage } from "./storage";
import { AsterClient } from "./aster-client";

async function checkFilledOrders() {
  try {
    const credentials = await storage.getApiCredentials();
    if (credentials.length === 0) {
      console.log("No credentials");
      return;
    }

    const client = new AsterClient(credentials[0]);
    const openPositions = await storage.getOpenPositions();

    console.log("\n=== CHECKING FOR FILLED ORDERS ===\n");

    for (const pos of openPositions.slice(0, 5)) {
      const allOrders = await client.getAllOrders({
        symbol: pos.symbol,
        limit: 50
      });

      const filledOrders = allOrders.filter(o => o.status === 'FILLED');
      const canceledOrders = allOrders.filter(o => o.status === 'CANCELED');
      const newOrders = allOrders.filter(o => o.status === 'NEW');

      console.log(`${pos.symbol} ${pos.side}:`);
      console.log(`  Total orders: ${allOrders.length}`);
      console.log(`  FILLED: ${filledOrders.length}`);
      console.log(`  CANCELED: ${canceledOrders.length}`);
      console.log(`  NEW (active): ${newOrders.length}`);

      if (filledOrders.length > 0) {
        console.log(`\n  Recent FILLED orders:`);
        for (const order of filledOrders.slice(0, 3)) {
          console.log(`    ${order.type} ${order.side} ${order.origQty} @ $${order.avgPrice} (avg) / $${order.price} (order)`);
        }
      }

      console.log();
    }

    // Check the database trades
    console.log("\n=== DATABASE TRADES VS EXCHANGE ORDERS ===\n");

    const allTrades = await storage.getTrades(100);
    console.log(`Total trades in DB: ${allTrades.length}`);

    const tradesWithZeroData = allTrades.filter(t =>
      parseFloat(t.size) === 0 || parseFloat(t.price) === 0
    );

    console.log(`Trades with zero size/price: ${tradesWithZeroData.length}`);

    // Show a few examples
    if (tradesWithZeroData.length > 0) {
      console.log(`\nExamples of zero-data trades:`);
      for (const trade of tradesWithZeroData.slice(0, 3)) {
        console.log(`  ${trade.tradeType} ${trade.symbol} ${trade.side}`);
        console.log(`    Size: ${trade.size}, Price: ${trade.price}`);
        console.log(`    Order ID: ${trade.asterOrderId}`);
        console.log(`    Position ID: ${trade.positionId?.substring(0, 8)}...`);

        // Try to find the corresponding order on exchange
        if (trade.asterOrderId) {
          try {
            const orders = await client.getAllOrders({
              symbol: trade.symbol,
              limit: 100
            });

            const matchingOrder = orders.find(o => o.orderId.toString() === trade.asterOrderId);
            if (matchingOrder) {
              console.log(`    Exchange order status: ${matchingOrder.status}`);
              console.log(`    Exchange executedQty: ${matchingOrder.executedQty}`);
              console.log(`    Exchange avgPrice: ${matchingOrder.avgPrice}`);
            } else {
              console.log(`    ⚠️  Order not found on exchange`);
            }
          } catch (e) {
            console.log(`    Error fetching order: ${e}`);
          }
        }
        console.log();
      }
    }

  } catch (error) {
    console.error("Error:", error);
  }
}

checkFilledOrders();
