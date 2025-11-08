import { db } from "./db";
import { tradingConfig, assetStrategyConfig, apiCredentials, liquidationEvents } from "@shared/schema";
import { eq, desc } from "drizzle-orm";

async function diagnoseTrading() {
  console.log("🔍 TRADING BOT DIAGNOSTIC\n");
  console.log("=" .repeat(60));

  // 1. Check API Credentials
  console.log("\n1️⃣  API CREDENTIALS");
  console.log("-".repeat(60));
  const credentials = await db.select().from(apiCredentials);
  if (credentials.length === 0) {
    console.log("❌ No API credentials found!");
    return;
  }

  for (const cred of credentials) {
    console.log(`\n   Credential: ${cred.name}`);
    console.log(`   ID: ${cred.id}`);
    console.log(`   Active: ${cred.isActive ? "✅ YES" : "⚠️  NO"}`);
    console.log(`   Exchange: ${cred.exchange}`);

    // Check trading config for this credential
    console.log(`\n   📋 Trading Config for ${cred.name}:`);
    const config = await db
      .select()
      .from(tradingConfig)
      .where(eq(tradingConfig.credentialId, cred.id))
      .limit(1);

    if (config.length === 0) {
      console.log(`   ⚠️  No trading config found for this credential!`);
    } else {
      const cfg = config[0];
      console.log(`   Enabled: ${cfg.enabled ? "✅ YES" : "❌ NO"}`);
      console.log(`   Hedge Mode: ${cfg.hedgeModeEnabled ? "✅ Enabled" : "⚪ Disabled"}`);
      console.log(`   Max Positions: ${cfg.maxConcurrentPositions}`);
      console.log(`   Max Capital Per Asset: ${cfg.maxCapitalPerAssetPercent}%`);
    }

    // Check strategies for this credential
    console.log(`\n   🎯 Asset Strategies for ${cred.name}:`);
    const strategies = await db
      .select()
      .from(assetStrategyConfig)
      .where(eq(assetStrategyConfig.credentialId, cred.id));

    if (strategies.length === 0) {
      console.log(`   ⚠️  No asset strategies configured!`);
    } else {
      console.log(`   Found ${strategies.length} strategies:`);
      const enabledStrategies = strategies.filter(s => s.enabled);
      console.log(`   Enabled: ${enabledStrategies.length}`);

      for (const strat of strategies) {
        const status = strat.enabled ? "✅" : "⚪";
        console.log(`   ${status} ${strat.symbol} - TP: ${strat.takeProfitPercent}%, SL: ${strat.stopLossPercent}%, Leverage: ${strat.leverage}x`);
      }
    }
  }

  // 2. Check Recent Liquidations
  console.log("\n\n2️⃣  RECENT LIQUIDATIONS");
  console.log("-".repeat(60));
  const recentLiqs = await db
    .select()
    .from(liquidationEvents)
    .orderBy(desc(liquidationEvents.timestamp))
    .limit(5);

  if (recentLiqs.length === 0) {
    console.log("⚠️  No liquidation events found in database!");
    console.log("   This could mean:");
    console.log("   - Liquidation stream not connected");
    console.log("   - No liquidations happening on exchange");
  } else {
    console.log(`Found ${recentLiqs.length} recent liquidations:\n`);
    for (const liq of recentLiqs) {
      const timestamp = new Date(liq.timestamp).toLocaleString();
      const sizeUsd = (parseFloat(liq.amount) * parseFloat(liq.price)).toFixed(2);
      console.log(`   ${timestamp} - ${liq.pair} ${liq.side} $${sizeUsd}`);
    }
  }

  // 3. Summary & Recommendations
  console.log("\n\n3️⃣  SUMMARY & RECOMMENDATIONS");
  console.log("-".repeat(60));

  const activeConfig = credentials.map(async (cred) => {
    const cfg = await db
      .select()
      .from(tradingConfig)
      .where(eq(tradingConfig.credentialId, cred.id))
      .limit(1);

    const strats = await db
      .select()
      .from(assetStrategyConfig)
      .where(eq(assetStrategyConfig.credentialId, cred.id));

    return {
      credential: cred.name,
      hasConfig: cfg.length > 0,
      isEnabled: cfg[0]?.enabled || false,
      hasStrategies: strats.length > 0,
      enabledStrategies: strats.filter(s => s.enabled).length,
    };
  });

  const results = await Promise.all(activeConfig);

  console.log("\nFor trading to work, you need:\n");
  for (const result of results) {
    console.log(`\n📌 ${result.credential}:`);
    console.log(`   ${result.hasConfig ? "✅" : "❌"} Trading config exists`);
    console.log(`   ${result.isEnabled ? "✅" : "❌"} Trading enabled`);
    console.log(`   ${result.hasStrategies ? "✅" : "❌"} Has asset strategies`);
    console.log(`   ${result.enabledStrategies > 0 ? "✅" : "❌"} Has enabled strategies (${result.enabledStrategies})`);

    if (!result.hasConfig) {
      console.log(`   ⚠️  ACTION: Create trading config in Settings`);
    }
    if (!result.isEnabled) {
      console.log(`   ⚠️  ACTION: Enable trading in Settings`);
    }
    if (!result.hasStrategies || result.enabledStrategies === 0) {
      console.log(`   ⚠️  ACTION: Create and enable asset strategies in Strategy Config`);
    }
  }

  console.log("\n\n4️⃣  ADDITIONAL CHECKS");
  console.log("-".repeat(60));
  console.log("✓ Check if trading engine is running (Start Trading button)");
  console.log("✓ Check error logs in the UI (Error Logs button)");
  console.log("✓ Verify liquidation stream is connected (check console logs)");
  console.log("✓ Ensure you have available balance in your account");

  console.log("\n" + "=".repeat(60));
}

diagnoseTrading()
  .then(() => {
    console.log("\n✅ Diagnostic complete!");
    process.exit(0);
  })
  .catch((error) => {
    console.error("\n❌ Error running diagnostic:", error);
    process.exit(1);
  });
