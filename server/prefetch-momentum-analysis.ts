/**
 * Pre-fetch and cache momentum analysis for top 30 assets
 * This ensures consistent data across all browsers/sessions
 *
 * Run with: npx tsx server/prefetch-momentum-analysis.ts
 */

import { db } from "./db";
import { apiCredentials, liquidationEvents, momentumAnalysisCache } from "@shared/schema";
import { eq, desc } from "drizzle-orm";
import { AsterClient } from "./aster-client";

async function getActiveCredential() {
  const results = await db.select().from(apiCredentials).where(eq(apiCredentials.isActive, true)).limit(1);
  if (results.length === 0) {
    throw new Error("No active credential found");
  }
  return results[0];
}

async function getLiquidationEvents() {
  return db.select().from(liquidationEvents).orderBy(desc(liquidationEvents.timestamp));
}

async function getMomentumCache(liquidationId: string) {
  const results = await db.select().from(momentumAnalysisCache)
    .where(eq(momentumAnalysisCache.liquidationId, liquidationId)).limit(1);
  return results[0];
}

async function createMomentumCache(cache: any) {
  const result = await db.insert(momentumAnalysisCache).values(cache).returning();
  return result[0];
}

async function prefetchMomentumAnalysis() {
  console.log("🚀 Starting momentum analysis pre-fetch for top 30 assets...\n");

  const lookAheadMinutes = 15;

  // Get active credential for API access
  const activeCredential = await getActiveCredential();
  const asterClient = new AsterClient(activeCredential);

  // Fetch all liquidations
  const allLiquidations = await getLiquidationEvents();
  console.log(`📊 Total liquidations in database: ${allLiquidations.length}\n`);

  if (allLiquidations.length < 10) {
    console.log("❌ Not enough liquidations to analyze");
    return;
  }

  // Group by asset
  const assetData: Record<string, typeof allLiquidations> = {};
  allLiquidations.forEach(liq => {
    if (!assetData[liq.pair]) {
      assetData[liq.pair] = [];
    }
    assetData[liq.pair].push(liq);
  });

  // Get top 30 assets by liquidation count
  const top30Assets = Object.entries(assetData)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 30);

  console.log("📈 Top 30 assets by liquidation count:");
  top30Assets.forEach(([symbol, liqs], idx) => {
    console.log(`  ${idx + 1}. ${symbol}: ${liqs.length} liquidations`);
  });
  console.log("");

  let totalProcessed = 0;
  let totalCached = 0;
  let totalSkipped = 0;
  let totalErrors = 0;

  for (const [symbol, liquidations] of top30Assets) {
    console.log(`\n🔄 Processing ${symbol} (${liquidations.length} liquidations)...`);

    // Sort by timestamp
    liquidations.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());

    let processed = 0;
    let cached = 0;
    let skipped = 0;
    let errors = 0;

    for (const liq of liquidations) {
      totalProcessed++;
      processed++;

      // Check if already cached
      const existingCache = await getMomentumCache(liq.id);
      if (existingCache) {
        skipped++;
        totalSkipped++;
        continue;
      }

      const currentPrice = parseFloat(liq.price);
      const currentTimestamp = new Date(liq.timestamp);
      const currentSide = liq.side.toUpperCase();

      try {
        // Fetch actual price candles for the next 15 minutes
        const startTime = currentTimestamp.getTime();
        const endTime = startTime + (lookAheadMinutes * 60 * 1000);

        const candles = await asterClient.getKlines({
          symbol,
          interval: '1m',
          startTime,
          endTime,
          limit: lookAheadMinutes
        });

        if (candles.length === 0) {
          errors++;
          totalErrors++;
          continue;
        }

        // Find the highest and lowest prices in the candles
        const highPrices = candles.map(c => parseFloat(c.high));
        const lowPrices = candles.map(c => parseFloat(c.low));
        const maxPrice = Math.max(...highPrices);
        const minPrice = Math.min(...lowPrices);

        const maxChangePercent = ((maxPrice - currentPrice) / currentPrice) * 100;
        const minChangePercent = ((minPrice - currentPrice) / currentPrice) * 100;

        // Save to cache
        await createMomentumCache({
          liquidationId: liq.id,
          symbol,
          side: currentSide,
          liquidationPrice: liq.price,
          liquidationTimestamp: currentTimestamp,
          maxPriceInWindow: maxPrice.toString(),
          minPriceInWindow: minPrice.toString(),
          maxChangePercent: maxChangePercent.toFixed(4),
          minChangePercent: minChangePercent.toFixed(4),
          lookAheadMinutes
        });

        cached++;
        totalCached++;

        // Rate limiting - small delay between API calls
        await new Promise(resolve => setTimeout(resolve, 50));

      } catch (error: any) {
        errors++;
        totalErrors++;
        if (error.message?.includes('rate limit')) {
          console.log(`  ⚠️ Rate limited, waiting 5 seconds...`);
          await new Promise(resolve => setTimeout(resolve, 5000));
        }
      }

      // Progress update every 100 liquidations
      if (processed % 100 === 0) {
        console.log(`  📍 ${symbol}: ${processed}/${liquidations.length} (${cached} new, ${skipped} cached, ${errors} errors)`);
      }
    }

    console.log(`  ✅ ${symbol}: Completed - ${cached} new, ${skipped} already cached, ${errors} errors`);
  }

  console.log("\n" + "=".repeat(60));
  console.log("📊 SUMMARY");
  console.log("=".repeat(60));
  console.log(`Total liquidations processed: ${totalProcessed}`);
  console.log(`New cache entries created: ${totalCached}`);
  console.log(`Already cached (skipped): ${totalSkipped}`);
  console.log(`Errors: ${totalErrors}`);
  console.log("=".repeat(60));
}

prefetchMomentumAnalysis()
  .then(() => {
    console.log("\n✅ Pre-fetch complete!");
    process.exit(0);
  })
  .catch((error) => {
    console.error("\n❌ Error:", error);
    process.exit(1);
  });
