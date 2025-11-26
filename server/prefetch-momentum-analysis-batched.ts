/**
 * Batched Pre-fetch for momentum analysis
 * Instead of one API call per liquidation, fetches larger time ranges
 * and processes multiple liquidations from the same candle data
 *
 * Run with: npx tsx server/prefetch-momentum-analysis-batched.ts
 */

import { db } from "./db";
import { apiCredentials, liquidationEvents, momentumAnalysisCache } from "@shared/schema";
import { eq, desc, and, inArray } from "drizzle-orm";
import { AsterClient } from "./aster-client";

const LOOK_AHEAD_MINUTES = 15;
const BATCH_HOURS = 4; // Fetch 4 hours of candles at a time
const CONCURRENT_INSERTS = 50; // Number of concurrent DB inserts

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

async function getCachedLiquidationIds(liquidationIds: string[]): Promise<Set<string>> {
  if (liquidationIds.length === 0) return new Set();

  // Query in batches to avoid query size limits
  const batchSize = 500;
  const cachedIds = new Set<string>();

  for (let i = 0; i < liquidationIds.length; i += batchSize) {
    const batch = liquidationIds.slice(i, i + batchSize);
    const results = await db.select({ liquidationId: momentumAnalysisCache.liquidationId })
      .from(momentumAnalysisCache)
      .where(inArray(momentumAnalysisCache.liquidationId, batch));

    results.forEach(r => cachedIds.add(r.liquidationId));
  }

  return cachedIds;
}

async function batchInsertCache(cacheEntries: any[]): Promise<number> {
  if (cacheEntries.length === 0) return 0;

  // Insert in batches
  const batchSize = 100;
  let inserted = 0;

  for (let i = 0; i < cacheEntries.length; i += batchSize) {
    const batch = cacheEntries.slice(i, i + batchSize);
    try {
      await db.insert(momentumAnalysisCache).values(batch).onConflictDoNothing();
      inserted += batch.length;
    } catch (error: any) {
      console.error(`  ⚠️ Batch insert error: ${error.message}`);
    }
  }

  return inserted;
}

interface Candle {
  openTime: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  closeTime: number;
}

async function prefetchMomentumAnalysisBatched() {
  console.log("🚀 Starting BATCHED momentum analysis pre-fetch...\n");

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

    // Get all liquidation IDs for this symbol
    const liquidationIds = liquidations.map(l => l.id);

    // Check which ones are already cached (batch query)
    console.log(`  📋 Checking cache for ${liquidationIds.length} liquidations...`);
    const cachedIds = await getCachedLiquidationIds(liquidationIds);
    console.log(`  ✓ Found ${cachedIds.size} already cached`);

    // Filter to only uncached liquidations
    const uncachedLiquidations = liquidations.filter(l => !cachedIds.has(l.id));
    totalSkipped += cachedIds.size;

    if (uncachedLiquidations.length === 0) {
      console.log(`  ✅ ${symbol}: All liquidations already cached`);
      continue;
    }

    console.log(`  📥 Need to process ${uncachedLiquidations.length} uncached liquidations`);

    // Group liquidations by time windows (4 hours each)
    const timeWindows: Map<number, typeof uncachedLiquidations> = new Map();
    const windowSize = BATCH_HOURS * 60 * 60 * 1000; // 4 hours in ms

    for (const liq of uncachedLiquidations) {
      const windowStart = Math.floor(liq.timestamp.getTime() / windowSize) * windowSize;
      if (!timeWindows.has(windowStart)) {
        timeWindows.set(windowStart, []);
      }
      timeWindows.get(windowStart)!.push(liq);
    }

    console.log(`  📦 Grouped into ${timeWindows.size} time windows`);

    let processed = 0;
    let cached = 0;
    let errors = 0;

    // Process each time window
    let windowCount = 0;
    for (const [windowStart, windowLiquidations] of timeWindows) {
      windowCount++;
      // Fetch candles for this entire window + 15 min buffer
      const startTime = windowStart;
      const endTime = windowStart + windowSize + (LOOK_AHEAD_MINUTES * 60 * 1000);

      if (windowCount % 10 === 1) {
        console.log(`  🔍 Fetching window ${windowCount}/${timeWindows.size} (${windowLiquidations.length} liquidations)...`);
      }

      try {
        // Fetch all 1-minute candles for this window
        const candles = await asterClient.getKlines({
          symbol,
          interval: '1m',
          startTime,
          endTime,
          limit: 1000 // Max we can get
        });

        if (candles.length === 0) {
          errors += windowLiquidations.length;
          totalErrors += windowLiquidations.length;
          continue;
        }

        // Create a map of timestamp -> candle for fast lookup
        const candleMap = new Map<number, Candle>();
        for (const candle of candles) {
          candleMap.set(candle.openTime, candle);
        }

        // Process each liquidation in this window
        const cacheEntries: any[] = [];

        for (const liq of windowLiquidations) {
          totalProcessed++;
          processed++;

          const currentPrice = parseFloat(liq.price);
          const currentTimestamp = liq.timestamp.getTime();
          const currentSide = liq.side.toUpperCase();

          // Find candles for the next 15 minutes after this liquidation
          const lookAheadCandles: Candle[] = [];
          for (let t = currentTimestamp; t < currentTimestamp + (LOOK_AHEAD_MINUTES * 60 * 1000); t += 60000) {
            // Round to minute
            const minuteStart = Math.floor(t / 60000) * 60000;
            const candle = candleMap.get(minuteStart);
            if (candle) {
              lookAheadCandles.push(candle);
            }
          }

          if (lookAheadCandles.length === 0) {
            errors++;
            totalErrors++;
            continue;
          }

          // Find the highest and lowest prices in the candles
          const highPrices = lookAheadCandles.map(c => parseFloat(c.high));
          const lowPrices = lookAheadCandles.map(c => parseFloat(c.low));
          const maxPrice = Math.max(...highPrices);
          const minPrice = Math.min(...lowPrices);

          const maxChangePercent = ((maxPrice - currentPrice) / currentPrice) * 100;
          const minChangePercent = ((minPrice - currentPrice) / currentPrice) * 100;

          cacheEntries.push({
            liquidationId: liq.id,
            symbol,
            side: currentSide,
            liquidationPrice: liq.price,
            liquidationTimestamp: new Date(currentTimestamp),
            maxPriceInWindow: maxPrice.toString(),
            minPriceInWindow: minPrice.toString(),
            maxChangePercent: maxChangePercent.toFixed(4),
            minChangePercent: minChangePercent.toFixed(4),
            lookAheadMinutes: LOOK_AHEAD_MINUTES
          });
        }

        // Batch insert all cache entries for this window
        const insertedCount = await batchInsertCache(cacheEntries);
        cached += insertedCount;
        totalCached += insertedCount;

        // Small delay between window API calls
        await new Promise(resolve => setTimeout(resolve, 100));

      } catch (error: any) {
        errors += windowLiquidations.length;
        totalErrors += windowLiquidations.length;
        if (error.message?.includes('rate limit')) {
          console.log(`  ⚠️ Rate limited, waiting 5 seconds...`);
          await new Promise(resolve => setTimeout(resolve, 5000));
        } else {
          console.log(`  ⚠️ Window error: ${error.message}`);
        }
      }

      // Progress update
      if (processed % 500 === 0 || processed === uncachedLiquidations.length) {
        console.log(`  📍 ${symbol}: ${processed}/${uncachedLiquidations.length} (${cached} cached, ${errors} errors)`);
      }
    }

    console.log(`  ✅ ${symbol}: Completed - ${cached} new, ${cachedIds.size} already cached, ${errors} errors`);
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

prefetchMomentumAnalysisBatched()
  .then(() => {
    console.log("\n✅ Batched pre-fetch complete!");
    process.exit(0);
  })
  .catch((error) => {
    console.error("\n❌ Error:", error);
    process.exit(1);
  });
