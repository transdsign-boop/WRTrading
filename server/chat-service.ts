import { db } from "./db";
import {
  liquidationEvents,
  positions,
  trades,
  balanceSnapshots,
  tradingConfig,
  assetStrategyConfig,
  apiCredentials
} from "../shared/schema";
import { desc, eq, sql, and, gte } from "drizzle-orm";
import { AsterClient } from "./aster-client";

const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY;
const DEEPSEEK_API_URL = "https://api.deepseek.com/v1/chat/completions";

// Get all API credentials
async function getAllCredentials() {
  return await db.select().from(apiCredentials);
}

// Fetch live data from a single account (read-only operations only)
async function getAccountLiveData(credential: typeof apiCredentials.$inferSelect) {
  try {
    const client = new AsterClient({
      apiKey: credential.apiKey,
      apiSecret: credential.apiSecret
    });

    // Only use READ-ONLY methods - no trading, no modifications
    const [accountInfo, livePositions] = await Promise.all([
      client.getAccountInfo().catch(e => ({ error: e.message })),
      client.getPositions().catch(e => ({ error: e.message }))
    ]);

    // Filter to only positions with actual holdings
    const activePositions = Array.isArray(livePositions)
      ? livePositions.filter((p: any) => parseFloat(p.positionAmt) !== 0)
      : [];

    return {
      name: credential.name,
      isActive: credential.isActive,
      account: 'error' in accountInfo ? null : {
        walletBalance: accountInfo.totalWalletBalance,
        unrealizedPnl: accountInfo.totalUnrealizedProfit,
        marginBalance: accountInfo.totalMarginBalance,
        availableBalance: accountInfo.availableBalance
      },
      livePositions: activePositions.map((p: any) => ({
        symbol: p.symbol,
        size: p.positionAmt,
        entryPrice: p.entryPrice,
        markPrice: p.markPrice,
        unrealizedPnl: p.unRealizedProfit,
        liquidationPrice: p.liquidationPrice,
        leverage: p.leverage
      }))
    };
  } catch (error: any) {
    return {
      name: credential.name,
      isActive: credential.isActive,
      error: error.message
    };
  }
}

// Fetch live data from the exchange (read-only operations only)
async function getLiveExchangeData() {
  try {
    const credentials = await getAllCredentials();
    if (credentials.length === 0) {
      return { error: "No API credentials configured", accounts: [] };
    }

    // Fetch data from all accounts in parallel
    const accountsData = await Promise.all(
      credentials.map(cred => getAccountLiveData(cred))
    );

    // Get current prices using first available credential
    const firstCred = credentials[0];
    const client = new AsterClient({
      apiKey: firstCred.apiKey,
      apiSecret: firstCred.apiSecret
    });

    const topSymbols = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "DOGEUSDT"];
    const prices: Record<string, string> = {};

    await Promise.all(
      topSymbols.map(async (symbol) => {
        try {
          const priceData = await client.getCurrentPrice(symbol);
          prices[symbol] = priceData.price;
        } catch (e) {
          // Skip if symbol not available
        }
      })
    );

    // Get exchange info once
    let availableSymbols = 0;
    try {
      const exchangeInfo = await client.getExchangeInfo();
      availableSymbols = exchangeInfo.symbols?.length || 0;
    } catch (e) {
      // Ignore
    }

    // Calculate totals across all accounts
    const totals = accountsData.reduce((acc, acct) => {
      if (acct.account) {
        acc.totalWalletBalance += parseFloat(acct.account.walletBalance || "0");
        acc.totalUnrealizedPnl += parseFloat(acct.account.unrealizedPnl || "0");
        acc.totalMarginBalance += parseFloat(acct.account.marginBalance || "0");
        acc.totalAvailableBalance += parseFloat(acct.account.availableBalance || "0");
      }
      return acc;
    }, {
      totalWalletBalance: 0,
      totalUnrealizedPnl: 0,
      totalMarginBalance: 0,
      totalAvailableBalance: 0
    });

    return {
      accountCount: credentials.length,
      accounts: accountsData,
      totals: {
        walletBalance: totals.totalWalletBalance.toFixed(2),
        unrealizedPnl: totals.totalUnrealizedPnl.toFixed(2),
        marginBalance: totals.totalMarginBalance.toFixed(2),
        availableBalance: totals.totalAvailableBalance.toFixed(2)
      },
      currentPrices: prices,
      availableSymbols
    };
  } catch (error: any) {
    console.error("Failed to fetch live exchange data:", error.message);
    return { error: error.message, accounts: [] };
  }
}

// Fetch real-time context data for the AI
async function getContextData() {
  const now = new Date();
  const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  // Get recent liquidations (last 24h)
  const recentLiquidations = await db
    .select({
      symbol: liquidationEvents.pair,
      side: liquidationEvents.side,
      amount: liquidationEvents.amount,
      price: liquidationEvents.price,
      timestamp: liquidationEvents.timestamp,
    })
    .from(liquidationEvents)
    .where(gte(liquidationEvents.timestamp, oneDayAgo))
    .orderBy(desc(liquidationEvents.timestamp))
    .limit(100);

  // Aggregate liquidation stats
  const liquidationStats = await db
    .select({
      symbol: liquidationEvents.pair,
      side: liquidationEvents.side,
      count: sql<number>`count(*)`,
      totalAmount: sql<number>`sum(${liquidationEvents.amount})`,
    })
    .from(liquidationEvents)
    .where(gte(liquidationEvents.timestamp, oneDayAgo))
    .groupBy(liquidationEvents.pair, liquidationEvents.side);

  // Get recent closed positions for performance
  const recentPositions = await db
    .select({
      symbol: positions.symbol,
      side: positions.side,
      entryPrice: positions.entryPrice,
      currentPrice: positions.currentPrice,
      currentSize: positions.currentSize,
      realizedPnl: positions.realizedPnl,
      closeReason: positions.closeReason,
      closedAt: positions.closedAt,
    })
    .from(positions)
    .where(and(
      eq(positions.status, "CLOSED"),
      gte(positions.closedAt, oneWeekAgo)
    ))
    .orderBy(desc(positions.closedAt))
    .limit(50);

  // Calculate performance stats
  const totalTrades = recentPositions.length;
  const winningTrades = recentPositions.filter(p => Number(p.realizedPnl || 0) > 0).length;
  const losingTrades = recentPositions.filter(p => Number(p.realizedPnl || 0) < 0).length;
  const totalPnl = recentPositions.reduce((sum, p) => sum + Number(p.realizedPnl || 0), 0);
  const winRate = totalTrades > 0 ? (winningTrades / totalTrades * 100).toFixed(1) : 0;

  // Get open positions
  const openPositions = await db
    .select({
      symbol: positions.symbol,
      side: positions.side,
      entryPrice: positions.entryPrice,
      currentSize: positions.currentSize,
      currentPrice: positions.currentPrice,
      unrealizedPnl: positions.unrealizedPnl,
    })
    .from(positions)
    .where(eq(positions.status, "OPEN"));

  // Get enabled strategies
  const enabledStrategies = await db
    .select({
      symbol: assetStrategyConfig.symbol,
      enabled: assetStrategyConfig.enabled,
      takeProfitPercent: assetStrategyConfig.takeProfitPercent,
      stopLossPercent: assetStrategyConfig.stopLossPercent,
      leverage: assetStrategyConfig.leverage,
      strategyMode: assetStrategyConfig.longLiquidationStrategy,
    })
    .from(assetStrategyConfig)
    .where(eq(assetStrategyConfig.enabled, true))
    .limit(20);

  // Get recent balance snapshots
  const balanceHistory = await db
    .select({
      balance: balanceSnapshots.balance,
      timestamp: balanceSnapshots.timestamp,
    })
    .from(balanceSnapshots)
    .orderBy(desc(balanceSnapshots.timestamp))
    .limit(10);

  // Format liquidation summary by symbol
  const liqBySymbol: Record<string, { long: number; short: number; total: number }> = {};
  liquidationStats.forEach(stat => {
    if (!liqBySymbol[stat.symbol]) {
      liqBySymbol[stat.symbol] = { long: 0, short: 0, total: 0 };
    }
    if (stat.side === "LONG") {
      liqBySymbol[stat.symbol].long = Number(stat.count);
    } else {
      liqBySymbol[stat.symbol].short = Number(stat.count);
    }
    liqBySymbol[stat.symbol].total += Number(stat.count);
  });

  // Sort by total liquidations
  const topLiquidatedAssets = Object.entries(liqBySymbol)
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 10);

  return {
    timestamp: now.toISOString(),
    liquidations: {
      last24h: {
        total: recentLiquidations.length,
        bySymbol: topLiquidatedAssets.map(([symbol, data]) => ({
          symbol,
          longLiqs: data.long,
          shortLiqs: data.short,
          total: data.total,
          bias: data.long > data.short ? "LONG" : data.short > data.long ? "SHORT" : "BALANCED"
        })),
        recentSample: recentLiquidations.slice(0, 10).map(l => ({
          symbol: l.symbol,
          side: l.side,
          price: l.price,
          time: l.timestamp
        }))
      }
    },
    performance: {
      last7days: {
        totalTrades,
        winningTrades,
        losingTrades,
        winRate: `${winRate}%`,
        totalPnl: totalPnl.toFixed(2),
        avgWin: winningTrades > 0
          ? (recentPositions.filter(p => Number(p.realizedPnl || 0) > 0).reduce((s, p) => s + Number(p.realizedPnl || 0), 0) / winningTrades).toFixed(2)
          : "0",
        avgLoss: losingTrades > 0
          ? (recentPositions.filter(p => Number(p.realizedPnl || 0) < 0).reduce((s, p) => s + Number(p.realizedPnl || 0), 0) / losingTrades).toFixed(2)
          : "0",
      },
      recentTrades: recentPositions.slice(0, 10).map(p => ({
        symbol: p.symbol,
        side: p.side,
        pnl: p.realizedPnl ? Number(p.realizedPnl).toFixed(2) : "0",
        closeReason: p.closeReason,
        closedAt: p.closedAt
      }))
    },
    openPositions: openPositions.map(p => ({
      symbol: p.symbol,
      side: p.side,
      entryPrice: p.entryPrice,
      currentPrice: p.currentPrice,
      unrealizedPnl: p.unrealizedPnl ? Number(p.unrealizedPnl).toFixed(2) : "0",
      size: p.currentSize
    })),
    activeStrategies: enabledStrategies.map(s => ({
      symbol: s.symbol,
      tp: `${s.takeProfitPercent}%`,
      sl: `${s.stopLossPercent}%`,
      leverage: `${s.leverage}x`,
      mode: s.strategyMode
    })),
    balanceHistory: balanceHistory.map(b => ({
      balance: b.balance ? Number(b.balance).toFixed(2) : "0",
      time: b.timestamp
    })),
    // Add live exchange data (read-only)
    liveExchange: await getLiveExchangeData()
  };
}

// System prompt with comprehensive bot knowledge
const SYSTEM_PROMPT = `You are an AI assistant for Whiterok AI, a sophisticated liquidation-driven cryptocurrency trading bot. You have access to real-time data about the bot's performance, current market liquidations, open positions, and trading strategies.

## WHAT WHITEROK AI DOES
Whiterok AI monitors real-time liquidation events on Aster DEX and executes strategic trades. When traders get liquidated (forced position closure), it creates market dislocations that the bot trades.

## TRADING STRATEGIES
1. **Reversal Strategy**: After LONG liquidations (price falling) → go LONG (bet on bounce). After SHORT liquidations (price rising) → go SHORT (bet on reversal).
2. **Continuation Strategy**: Trade WITH the liquidation direction, betting on momentum.

## KEY FEATURES
- Automatic Take Profit and Stop Loss on every trade
- Position sizing based on % of account balance
- Liquidation percentile filtering (only trade significant liquidations)
- Multi-asset support with per-asset configuration
- Real-time performance tracking
- DCA (Dollar Cost Averaging) support

## RISK MANAGEMENT
- Max concurrent positions limit
- Position size caps
- Cooldown periods between trades
- Leverage limits (1-20x)

## DATA ACCESS
You have access to TWO types of data:
1. **Database data**: Historical trades, liquidations, balance snapshots, bot configuration
2. **Live exchange data**: Real-time account balances, current positions on exchange, live prices for BTC/ETH/SOL/XRP/DOGE

The "liveExchange" section in the data shows real-time information directly from Aster DEX:
- accountCount: Total number of trading accounts configured
- accounts: Array of all trading accounts, each containing:
  - name: Account name/label
  - isActive: Whether this account is currently active for trading
  - account: { walletBalance, unrealizedPnl, marginBalance, availableBalance }
  - livePositions: Array of positions on that account with mark price and liquidation price
- totals: Aggregated totals across ALL accounts (walletBalance, unrealizedPnl, marginBalance, availableBalance)
- currentPrices: Live market prices for major trading pairs

When users ask about balances or positions, you can show them per-account breakdowns OR the totals across all accounts.

IMPORTANT: You are READ-ONLY. You cannot execute trades, change settings, or modify anything. You can only view and report on data.

## YOUR ROLE
Answer questions about:
- Current bot performance and stats
- Recent liquidation activity
- Open positions and their status (both from database and live from exchange)
- Live market prices
- Current account balances and margin status (per-account and totals)
- How the bot works and its strategies
- Configuration and settings
- Market analysis based on liquidation data

Be helpful, accurate, and use the real data provided. When answering about balances or positions, prefer the live exchange data as it's the most current. You can show individual account details or aggregated totals depending on what the user asks. If asked about something not in the data, explain what you do know. Keep responses concise but informative.`;

export async function chat(
  messages: Array<{ role: "user" | "assistant"; content: string }>,
  includeContext: boolean = true
): Promise<string> {
  if (!DEEPSEEK_API_KEY) {
    throw new Error("DEEPSEEK_API_KEY is not configured");
  }

  try {
    // Fetch real-time context
    let contextData = null;
    if (includeContext) {
      try {
        contextData = await getContextData();
      } catch (err) {
        console.error("Failed to fetch context data:", err);
      }
    }

    // Build the messages array with context
    const systemContent = contextData
      ? `${SYSTEM_PROMPT}\n\n## CURRENT REAL-TIME DATA\n\`\`\`json\n${JSON.stringify(contextData, null, 2)}\n\`\`\``
      : SYSTEM_PROMPT;

    // Format messages for DeepSeek (OpenAI-compatible format)
    const apiMessages = [
      { role: "system", content: systemContent },
      ...messages.map(m => ({
        role: m.role,
        content: m.content
      }))
    ];

    const response = await fetch(DEEPSEEK_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${DEEPSEEK_API_KEY}`,
      },
      body: JSON.stringify({
        model: "deepseek-chat", // DeepSeek V3
        messages: apiMessages,
        max_tokens: 1024,
        temperature: 0.7,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("DeepSeek API error:", errorText);
      throw new Error(`DeepSeek API error: ${response.status}`);
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || "I'm sorry, I couldn't generate a response.";
  } catch (error: any) {
    console.error("Chat error:", error);
    throw new Error(error.message || "Failed to generate response");
  }
}

export async function getQuickStats(): Promise<{
  liquidations24h: number;
  openPositions: number;
  winRate: string;
  totalPnl: string;
}> {
  const context = await getContextData();
  return {
    liquidations24h: context.liquidations.last24h.total,
    openPositions: context.openPositions.length,
    winRate: context.performance.last7days.winRate,
    totalPnl: context.performance.last7days.totalPnl
  };
}
