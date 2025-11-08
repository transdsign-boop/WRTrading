import { db } from "./server/db";
import { apiCredentials } from "@shared/schema";
import { AsterClient } from "./server/aster-client";

async function fetchLeverageBrackets() {
  console.log("=== FETCHING LEVERAGE BRACKETS FROM EXCHANGE ===\n");

  // Get API credentials
  const creds = await db.select().from(apiCredentials).limit(1);
  if (creds.length === 0) {
    console.error("❌ No API credentials found");
    process.exit(1);
  }

  const client = new AsterClient(creds[0]);

  try {
    const brackets = await client.getLeverageBrackets();

    console.log(`Found ${brackets.length} symbols with leverage info\n`);

    // Group by max leverage
    const byMaxLeverage = new Map<number, string[]>();

    for (const bracket of brackets) {
      const maxLev = bracket.brackets?.[0]?.initialLeverage || 0;
      if (!byMaxLeverage.has(maxLev)) {
        byMaxLeverage.set(maxLev, []);
      }
      byMaxLeverage.get(maxLev)!.push(bracket.symbol);
    }

    console.log("=== MAX LEVERAGE BY SYMBOL ===\n");

    const sortedLeverages = Array.from(byMaxLeverage.keys()).sort((a, b) => b - a);

    for (const maxLev of sortedLeverages) {
      const symbols = byMaxLeverage.get(maxLev)!;
      console.log(`${maxLev}x: ${symbols.length} symbols`);
      console.log(`  Examples: ${symbols.slice(0, 5).join(", ")}`);
      console.log();
    }

    // Show some specific examples
    console.log("\n=== SAMPLE SYMBOLS WITH DETAILS ===\n");
    const sampleSymbols = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT"];

    for (const symbol of sampleSymbols) {
      const bracket = brackets.find((b: any) => b.symbol === symbol);
      if (bracket) {
        console.log(`${symbol}:`);
        console.log(`  Max Leverage: ${bracket.brackets[0].initialLeverage}x`);
        console.log(`  Brackets: ${bracket.brackets.length}`);
        bracket.brackets.slice(0, 3).forEach((b: any) => {
          console.log(`    Up to ${b.notionalCap} USDT: ${b.initialLeverage}x leverage`);
        });
        console.log();
      }
    }

  } catch (error: any) {
    console.error("❌ Error:", error.message);
    process.exit(1);
  }

  process.exit(0);
}

fetchLeverageBrackets().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
