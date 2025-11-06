import { storage } from "./storage";

async function analyzeDcaOrders() {
  try {
    const openPositions = await storage.getOpenPositions();
    const allTrades = await storage.getTrades(1000);

    console.log("\n=== ANALYZING DCA BEHAVIOR ===\n");

    for (const pos of openPositions) {
      const trades = allTrades.filter(t => t.positionId === pos.id);

      if (trades.length === 0) continue;

      const entryTrades = trades.filter(t => t.tradeType === 'ENTRY');
      const dcaTrades = trades.filter(t => t.tradeType === 'DCA');

      if (dcaTrades.length === 0) continue;

      console.log(`\n${pos.symbol} ${pos.side}`);
      console.log(`Position Entry Price: $${pos.entryPrice}`);
      console.log(`Position Size: ${pos.currentSize}`);
      console.log(`DCA Count: ${dcaTrades.length}\n`);

      // Show ENTRY trade
      if (entryTrades.length > 0) {
        const entry = entryTrades[0];
        console.log(`  ENTRY: ${entry.size} @ $${entry.price}`);
      }

      // Show all DCA trades
      dcaTrades.forEach((dca, i) => {
        const price = parseFloat(dca.price);
        const size = parseFloat(dca.size);
        const entryPrice = parseFloat(pos.entryPrice);

        // Check if price improved
        let priceImproved = false;
        if (pos.side === 'LONG') {
          priceImproved = price < entryPrice;
        } else {
          priceImproved = price > entryPrice;
        }

        const status = priceImproved ? '✅' : '❌ WRONG DIRECTION';
        console.log(`  DCA ${i + 1}: ${size} @ $${price} ${status}`);
      });

      // Check if all sizes are the same
      const sizes = dcaTrades.map(t => parseFloat(t.size));
      const uniqueSizes = new Set(sizes);

      if (uniqueSizes.size === 1 && sizes.length > 1) {
        console.log(`\n  ⚠️  WARNING: All DCA orders have same size (${sizes[0]})`);
        console.log(`     Expected: DCA sizes should increase by ${pos.side} strategy config`);
      }

      // Check price direction
      const prices = dcaTrades.map(t => parseFloat(t.price));
      if (pos.side === 'LONG') {
        const allLower = prices.every(p => p < parseFloat(pos.entryPrice));
        if (!allLower) {
          console.log(`\n  ❌ ERROR: LONG position has DCA at price >= entry price`);
        }
      } else {
        const allHigher = prices.every(p => p > parseFloat(pos.entryPrice));
        if (!allHigher) {
          console.log(`\n  ❌ ERROR: SHORT position has DCA at price <= entry price`);
        }
      }
    }

    // Check the actual exchange orders
    console.log("\n\n=== CHECKING EXCHANGE ORDERS ===\n");

    const credentials = await storage.getApiCredentials();
    if (credentials.length === 0) {
      console.log("No credentials found");
      return;
    }

    const { AsterClient } = await import("./aster-client");
    const client = new AsterClient(credentials[0]);

    // Check a few positions on exchange
    for (const pos of openPositions.slice(0, 3)) {
      try {
        const orders = await client.getOpenOrders(pos.symbol);
        console.log(`\n${pos.symbol} ${pos.side} - Open Orders: ${orders.length}`);

        for (const order of orders.slice(0, 5)) {
          console.log(`  ${order.type} ${order.side} ${order.origQty} @ $${order.price}`);
        }
      } catch (error: any) {
        console.log(`  Error fetching orders: ${error.message}`);
      }
    }

  } catch (error) {
    console.error("Error:", error);
  }
}

analyzeDcaOrders();
