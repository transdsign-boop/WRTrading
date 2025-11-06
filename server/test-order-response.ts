import { storage } from "./storage";
import { AsterClient } from "./aster-client";

async function testOrderResponse() {
  try {
    const credentials = await storage.getApiCredentials();
    if (credentials.length === 0) {
      console.log("No credentials");
      return;
    }

    const client = new AsterClient(credentials[0]);

    // Get a recent order to see what the response looks like
    const openPositions = await storage.getOpenPositions();

    if (openPositions.length === 0) {
      console.log("No open positions");
      return;
    }

    const pos = openPositions[0];
    console.log(`\nChecking orders for ${pos.symbol}...`);

    const allOrders = await client.getAllOrders({
      symbol: pos.symbol,
      limit: 10
    });

    console.log(`\nFound ${allOrders.length} orders\n`);

    for (const order of allOrders.slice(0, 5)) {
      console.log(`Order ID: ${order.orderId}`);
      console.log(`  Type: ${order.type}`);
      console.log(`  Side: ${order.side}`);
      console.log(`  Status: ${order.status}`);
      console.log(`  origQty: ${order.origQty}`);
      console.log(`  executedQty: ${order.executedQty}`);
      console.log(`  price: ${order.price}`);
      console.log(`  avgPrice: ${order.avgPrice}`);
      console.log(`  Raw: ${JSON.stringify(order, null, 2)}`);
      console.log();
    }

    // Check what parseFloat returns for these
    const testOrder = allOrders[0];
    if (testOrder) {
      console.log("\nParsing test:");
      console.log(`  parseFloat(avgPrice="${testOrder.avgPrice}") = ${parseFloat(testOrder.avgPrice)}`);
      console.log(`  parseFloat(price="${testOrder.price}") = ${parseFloat(testOrder.price)}`);
      console.log(`  parseFloat(executedQty="${testOrder.executedQty}") = ${parseFloat(testOrder.executedQty)}`);
      console.log(`  parseFloat(origQty="${testOrder.origQty}") = ${parseFloat(testOrder.origQty)}`);
    }

  } catch (error) {
    console.error("Error:", error);
  }
}

testOrderResponse();
