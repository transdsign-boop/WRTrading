import { storage } from "./storage";

/**
 * Backfill closing trades for positions that were closed but don't have closing trade records
 */
async function backfillClosingTrades() {
  console.log("🔄 Starting backfill of closing trades...");

  // Get all closed positions
  const closedPositions = await storage.getClosedPositions();

  console.log(`Found ${closedPositions.length} closed positions`);

  let backfilledCount = 0;
  let skippedCount = 0;

  for (const position of closedPositions) {
    // Check if there's already a closing trade for this position
    const existingTrades = await storage.getTradesByPosition(position.id);
    const hasClosingTrade = existingTrades.some(
      (trade) =>
        trade.tradeType === "TAKE_PROFIT" ||
        trade.tradeType === "STOP_LOSS" ||
        trade.tradeType === "MANUAL" ||
        trade.tradeType === "EMERGENCY"
    );

    if (hasClosingTrade) {
      skippedCount++;
      continue;
    }

    // No closing trade found - create one
    console.log(`📝 Creating closing trade for ${position.symbol} (${position.id})`);

    const closeSide = position.side === "LONG" ? "SELL" : "BUY";
    const positionSize = parseFloat(position.currentSize);

    // Use the current price from when position was closed
    // If not available, use entry price as fallback
    const closePrice = parseFloat(position.currentPrice || position.entryPrice);
    const totalValue = positionSize * closePrice;

    const tradeData = {
      positionId: position.id,
      tradeType: (position.closeReason || "MANUAL") as "TAKE_PROFIT" | "STOP_LOSS" | "MANUAL" | "EMERGENCY",
      side: closeSide,
      symbol: position.symbol,
      price: closePrice.toString(),
      size: positionSize.toString(),
      costUsd: totalValue.toString(),
      leverage: null,
      liquidationEventId: null,
      asterOrderId: null,
      status: "executed" as const,
      executedAt: position.closedAt || position.createdAt,
    };

    await storage.createTrade(tradeData);
    backfilledCount++;
  }

  console.log("\n✅ Backfill complete!");
  console.log(`   Created: ${backfilledCount} closing trades`);
  console.log(`   Skipped: ${skippedCount} (already had closing trades)`);

  process.exit(0);
}

backfillClosingTrades().catch((error) => {
  console.error("❌ Error during backfill:", error);
  process.exit(1);
});
