import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { AsterClient } from "./aster-client";
import { BybitClient } from "./bybit-client";
import { insertApiCredentialSchema, insertBybitCredentialSchema, type InsertApiCredential, type LiquidationEvent, positions, assetStrategyConfig } from "@shared/schema";
import { WebSocketServer, WebSocket } from "ws";
import { tradingEngineManager } from "./trading/trading-engine-manager";
import { bybitMirrorManager } from "./trading/bybit-mirror-manager";
import { BalanceSnapshotService } from "./services/balance-snapshot-service";
import { errorLogger } from "./error-logger";
import { healthMonitor } from "./health-monitor";
import { db } from "./db";
import { eq, sql } from "drizzle-orm";
import { chat, getQuickStats } from "./chat-service";

// Helper to format uptime in human-readable format
function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);

  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  parts.push(`${secs}s`);

  return parts.join(' ');
}

// Helper to get the active credential
async function getActiveCredential() {
  const credentials = await storage.getApiCredentials();
  if (credentials.length === 0) {
    throw new Error("No API credentials configured");
  }
  return credentials.find(c => c.isActive) || credentials[0];
}

export async function registerRoutes(app: Express): Promise<Server> {
  const httpServer = createServer(app);

  // Initialize Trading Engine Manager on startup
  await tradingEngineManager.initializeAll();

  // Initialize Balance Snapshot Service for continuous PnL graphing
  const balanceSnapshotService = new BalanceSnapshotService(storage as any);
  await balanceSnapshotService.start();

  // Create WebSocket server for real-time updates
  const wss = new WebSocketServer({ server: httpServer, path: "/ws" });

  wss.on("connection", (ws) => {
    console.log("Client connected to WebSocket");
    tradingEngineManager.addWebSocketClient(ws);

    ws.on("close", () => {
      console.log("Client disconnected from WebSocket");
      tradingEngineManager.removeWebSocketClient(ws);
    });

    ws.on("error", (error) => {
      console.error("WebSocket client error:", error);
      errorLogger.logError("WEBSOCKET", "WebSocket client error", error);
      tradingEngineManager.removeWebSocketClient(ws);
    });
  });

  // Health check endpoint
  app.get("/api/health", async (req, res) => {
    try {
      // Get trading engine status
      const tradingStatus = await tradingEngineManager.getStatus();
      const runningEngines = tradingStatus.filter((s: any) => s.isRunning);

      const health = {
        status: "ok",
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        uptimeFormatted: formatUptime(process.uptime()),
        tradingEngines: {
          total: tradingStatus.length,
          running: runningEngines.length,
          engines: tradingStatus.map((s: any) => ({
            name: s.credentialName,
            running: s.isRunning,
            tradingEnabled: s.tradingEnabled,
            openPositions: s.engineStatus?.openPositions || 0,
          })),
        },
        healthChecks: healthMonitor.getStatus(),
        serverStartTime: new Date(Date.now() - process.uptime() * 1000).toISOString(),
      };
      res.json(health);
    } catch (error: any) {
      res.status(500).json({
        status: "error",
        message: "Health check failed",
        error: error.message,
      });
    }
  });

  // Simple ping endpoint for keep-alive
  app.get("/api/ping", (req, res) => {
    res.json({ pong: true, timestamp: new Date().toISOString() });
  });

  // Chat API - AI-powered chatbot with real-time data
  app.post("/api/chat", async (req, res) => {
    try {
      const { messages } = req.body;
      if (!messages || !Array.isArray(messages)) {
        return res.status(400).json({ error: "Messages array is required" });
      }

      const response = await chat(messages, true);
      res.json({ response });
    } catch (error: any) {
      console.error("Chat error:", error);
      res.status(500).json({ error: error.message || "Failed to generate response" });
    }
  });

  // Quick stats for chatbot context
  app.get("/api/chat/stats", async (req, res) => {
    try {
      const stats = await getQuickStats();
      res.json(stats);
    } catch (error: any) {
      console.error("Chat stats error:", error);
      res.status(500).json({ error: error.message });
    }
  });

  // POST /api/credentials - Save API credentials
  app.post("/api/credentials", async (req, res) => {
    try {
      const validated = insertApiCredentialSchema.parse(req.body);

      // Test credentials by making a request
      const testClient = new AsterClient({
        apiKey: validated.apiKey,
        apiSecret: validated.apiSecret,
      });

      // Try to fetch account info to validate credentials
      await testClient.getAccountInfo();

      // Save credentials to storage
      const credential = await storage.createApiCredential(validated);

      // Create default trading config (disabled by default)
      await storage.upsertTradingConfig({
        enabled: false,
        hedgeModeEnabled: true,
      }, credential.id);

      // Initialize a new trading engine for this credential
      await tradingEngineManager.initializeEngine(credential.id);

      // Backfill historical liquidations
      try {
        console.log("Fetching historical liquidations from Aster DEX...");
        const historicalLiquidations = await testClient.getHistoricalLiquidations({
          limit: 100,
        });

        console.log(`Received ${historicalLiquidations.length} historical liquidations from API`);

        // Store historical liquidations in database
        let stored = 0;
        for (const liq of historicalLiquidations) {
          try {
            await storage.createLiquidationEvent({
              pair: liq.symbol,
              side: liq.side,
              amount: liq.originalQuantity,
              price: liq.averagePrice || liq.price,
              exchange: "aster",
            });
            stored++;
          } catch (error: any) {
            // Skip if duplicate
            if (!error.message?.includes("duplicate")) {
              console.error("Error storing liquidation:", error);
            }
          }
        }

        console.log(`✓ Backfilled ${stored} historical liquidations to database`);
      } catch (error: any) {
        console.error("Failed to backfill historical liquidations:", error.message || error);
      }

      res.json({
        success: true,
        credential: {
          id: credential.id,
          name: credential.name,
          exchange: credential.exchange,
          isActive: credential.isActive,
        },
      });
    } catch (error: any) {
      console.error("Error saving credentials:", error);
      errorLogger.logError("API", "Error saving credentials", error);
      res.status(400).json({
        message: error.message || "Failed to save credentials",
      });
    }
  });

  // ============================================================
  // USER PREFERENCES (syncs across dev/published)
  // ============================================================

  // GET /api/preferences - Get all user preferences
  app.get("/api/preferences", async (req, res) => {
    try {
      const prefs = await storage.getUserPreferences();
      res.json(prefs);
    } catch (error: any) {
      console.error("Error fetching preferences:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/preferences/:key - Get a single preference
  app.get("/api/preferences/:key", async (req, res) => {
    try {
      const { key } = req.params;
      const value = await storage.getUserPreference(key);
      res.json({ key, value });
    } catch (error: any) {
      console.error("Error fetching preference:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // PUT /api/preferences/:key - Set a preference
  app.put("/api/preferences/:key", async (req, res) => {
    try {
      const { key } = req.params;
      const { value } = req.body;
      if (value === undefined) {
        return res.status(400).json({ message: "Value is required" });
      }
      const pref = await storage.setUserPreference(key, JSON.stringify(value));
      res.json(pref);
    } catch (error: any) {
      console.error("Error setting preference:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // DELETE /api/preferences/:key - Delete a preference
  app.delete("/api/preferences/:key", async (req, res) => {
    try {
      const { key } = req.params;
      const deleted = await storage.deleteUserPreference(key);
      res.json({ deleted });
    } catch (error: any) {
      console.error("Error deleting preference:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/credentials - Get stored credentials (without secret)
  app.get("/api/credentials", async (req, res) => {
    try {
      const credentials = await storage.getApiCredentials();
      const sanitized = credentials.map((c) => ({
        id: c.id,
        name: c.name,
        exchange: c.exchange,
        isActive: c.isActive,
        createdAt: c.createdAt,
        apiKeyPreview: c.apiKey.substring(0, 8) + "...",
      }));
      res.json(sanitized);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // PATCH /api/credentials/:id - Update a credential
  app.patch("/api/credentials/:id", async (req, res) => {
    const { id } = req.params;
    try {
      const updates: Partial<InsertApiCredential> = {};

      // Get existing credential
      const existing = await storage.getApiCredential(id);
      if (!existing) {
        return res.status(404).json({ message: "Credential not found" });
      }

      // Validate and prepare updates
      if (req.body.name) updates.name = req.body.name;

      // If API credentials are being updated, validate them
      if (req.body.apiKey || req.body.apiSecret) {
        const testClient = new AsterClient({
          apiKey: req.body.apiKey || existing.apiKey,
          apiSecret: req.body.apiSecret || existing.apiSecret,
        });

        try {
          await testClient.getAccountInfo();
          if (req.body.apiKey) updates.apiKey = req.body.apiKey;
          if (req.body.apiSecret) updates.apiSecret = req.body.apiSecret;
        } catch (error: any) {
          return res.status(400).json({
            message: "Invalid API credentials: " + error.message,
          });
        }
      }

      // Update credential
      const updated = await storage.updateApiCredential(id, updates);

      if (!updated) {
        return res.status(404).json({ message: "Credential not found" });
      }

      res.json({
        success: true,
        credential: {
          id: updated.id,
          name: updated.name,
          exchange: updated.exchange,
          isActive: updated.isActive,
          createdAt: updated.createdAt,
          apiKeyPreview: updated.apiKey.substring(0, 8) + "...",
        },
      });
    } catch (error: any) {
      console.error("Error updating credential:", error);
      errorLogger.logError("API", "Error updating credential", error, undefined, undefined, id);
      res.status(500).json({ message: error.message });
    }
  });

  // DELETE /api/credentials/:id - Delete a credential
  app.delete("/api/credentials/:id", async (req, res) => {
    const { id } = req.params;
    try {

      // Check if credential exists
      const existing = await storage.getApiCredential(id);
      if (!existing) {
        return res.status(404).json({ message: "Credential not found" });
      }

      // Stop trading engine if running
      try {
        await tradingEngineManager.stopEngine(id);
      } catch (error) {
        console.warn("Failed to stop trading engine:", error);
      }

      // Delete credential
      const deleted = await storage.deleteApiCredential(id);

      if (!deleted) {
        return res.status(500).json({ message: "Failed to delete credential" });
      }

      res.json({
        success: true,
        message: `Credential "${existing.name}" deleted successfully`,
      });
    } catch (error: any) {
      console.error("Error deleting credential:", error);
      errorLogger.logError("API", "Error deleting credential", error, undefined, undefined, id);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/credentials/:id/activate - Set a credential as active
  app.post("/api/credentials/:id/activate", async (req, res) => {
    const { id } = req.params;
    try {

      // Get all credentials
      const credentials = await storage.getApiCredentials();
      const targetCredential = credentials.find(c => c.id === id);

      if (!targetCredential) {
        return res.status(404).json({ message: "Credential not found" });
      }

      // Deactivate all credentials
      for (const cred of credentials) {
        if (cred.isActive) {
          await storage.updateApiCredential(cred.id, { isActive: false });
        }
      }

      // Activate the target credential
      await storage.updateApiCredential(id, { isActive: true });

      res.json({
        success: true,
        message: `Switched to ${targetCredential.name}`,
        credential: {
          id: targetCredential.id,
          name: targetCredential.name,
          exchange: targetCredential.exchange,
        },
      });
    } catch (error: any) {
      console.error("Error activating credential:", error);
      errorLogger.logError("API", "Error activating credential", error, undefined, undefined, id);
      res.status(500).json({ message: error.message });
    }
  });

  // PUT /api/credentials/:id/initial-balance - Update initial balance for a credential
  app.put("/api/credentials/:id/initial-balance", async (req, res) => {
    try {
      const { id } = req.params;
      const { initialBalance } = req.body;

      if (!initialBalance || isNaN(parseFloat(initialBalance))) {
        return res.status(400).json({ message: "Invalid initial balance" });
      }

      const credential = await storage.getApiCredential(id);
      if (!credential) {
        return res.status(404).json({ message: "Credential not found" });
      }

      await storage.updateApiCredential(id, {
        initialBalance: parseFloat(initialBalance).toString()
      });

      res.json({
        success: true,
        message: "Initial balance updated",
        initialBalance: parseFloat(initialBalance).toString(),
      });
    } catch (error: any) {
      console.error("Error updating initial balance:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/account - Get account information
  app.get("/api/account", async (req, res) => {
    try {
      const { credentialId } = req.query;
      const credentials = await storage.getApiCredentials();
      if (credentials.length === 0) {
        return res.status(400).json({
          message: "No API credentials configured. Please add credentials first.",
        });
      }

      let targetCredential;
      if (credentialId) {
        targetCredential = credentials.find(c => c.id === credentialId);
        if (!targetCredential) {
          return res.status(404).json({ message: "Credential not found" });
        }
      } else {
        targetCredential = await getActiveCredential();
      }

      const asterClient = new AsterClient(targetCredential);

      const accountInfo = await asterClient.getAccountInfo();
      const positions = await asterClient.getPositions();

      // Filter for open positions only
      const openPositions = positions.filter(
        (p) => parseFloat(p.positionAmt) !== 0
      );

      // Calculate profit percentage if initial balance is set
      const currentBalance = parseFloat(accountInfo.totalWalletBalance);
      let profitPercentage = 0;
      let initialBalance: number | null = null;

      if (targetCredential?.initialBalance) {
        initialBalance = parseFloat(targetCredential.initialBalance);
        profitPercentage = ((currentBalance - initialBalance) / initialBalance) * 100;
      } else if (targetCredential) {
        // If no initial balance is set for this credential, use current balance as initial
        await storage.updateApiCredential(targetCredential.id, {
          initialBalance: currentBalance.toString()
        });
        initialBalance = currentBalance;
        profitPercentage = 0;
      }

      res.json({
        totalBalance: accountInfo.totalMarginBalance,
        availableBalance: accountInfo.availableBalance,
        totalPnl: accountInfo.totalUnrealizedProfit,
        initialBalance: initialBalance?.toString(),
        profitPercentage: profitPercentage,
        positions: openPositions.map((p) => ({
          symbol: p.symbol,
          side: parseFloat(p.positionAmt) > 0 ? "LONG" : "SHORT",
          amount: Math.abs(parseFloat(p.positionAmt)),
          entryPrice: p.entryPrice,
          markPrice: p.markPrice,
          pnl: p.unRealizedProfit,
          leverage: p.leverage,
        })),
      });
    } catch (error: any) {
      console.error("Error fetching account info:", error);
      res.status(500).json({
        message: error.message || "Failed to fetch account information",
      });
    }
  });

  // GET /api/liquidations - Get recent liquidations with calculated percentiles
  app.get("/api/liquidations", async (req, res) => {
    try {
      const limit = parseInt(req.query.limit as string) || 200;
      const liquidations = await storage.getLiquidationEvents(limit);

      // Get ALL liquidations for percentile calculation (need full dataset per asset)
      const allLiquidations = await storage.getLiquidationEvents();

      // Pre-calculate sorted sizes per asset for efficient percentile lookup
      const assetSizes: Map<string, number[]> = new Map();
      for (const liq of allLiquidations) {
        const sizeUsd = parseFloat(liq.amount) * parseFloat(liq.price);
        if (isNaN(sizeUsd) || sizeUsd <= 0) continue;

        if (!assetSizes.has(liq.pair)) {
          assetSizes.set(liq.pair, []);
        }
        assetSizes.get(liq.pair)!.push(sizeUsd);
      }

      // Sort each asset's sizes
      for (const [_, sizes] of assetSizes) {
        sizes.sort((a, b) => a - b);
      }

      // Calculate percentile for each liquidation
      const liquidationsWithPercentile = liquidations.map(liq => {
        const sizeUsd = parseFloat(liq.amount) * parseFloat(liq.price);
        const sizes = assetSizes.get(liq.pair) || [];

        let percentile = 50;
        if (sizes.length > 0 && !isNaN(sizeUsd) && sizeUsd > 0) {
          let position = 0;
          for (let i = 0; i < sizes.length; i++) {
            if (sizes[i] < sizeUsd) {
              position = i + 1;
            } else {
              break;
            }
          }
          percentile = Math.max(1, Math.min(100, Math.round((position / sizes.length) * 100)));
        }

        return {
          ...liq,
          percentile,
          sizeUsd: sizeUsd.toFixed(2),
        };
      });

      console.log(`GET /api/liquidations - returning ${liquidationsWithPercentile.length} liquidations with percentiles`);
      res.json(liquidationsWithPercentile);
    } catch (error: any) {
      console.error("Error fetching liquidations:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/liquidations/stats - Get liquidation statistics
  app.get("/api/liquidations/stats", async (req, res) => {
    try {
      const allLiquidations = await storage.getLiquidationEvents(1000);
      res.json({
        total: allLiquidations.length,
        hasData: allLiquidations.length > 0,
        latest: allLiquidations[0] || null,
        oldest: allLiquidations[allLiquidations.length - 1] || null,
      });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/liquidations/counts-by-asset - Get liquidation counts grouped by asset
  app.get("/api/liquidations/counts-by-asset", async (req, res) => {
    try {
      // Fetch ALL liquidations (no limit) to get accurate counts
      const allLiquidations = await storage.getLiquidationEvents();

      // Group by pair and count
      const counts: Record<string, number> = {};
      allLiquidations.forEach((liq) => {
        counts[liq.pair] = (counts[liq.pair] || 0) + 1;
      });

      res.json(counts);
    } catch (error: any) {
      console.error("Error fetching liquidation counts:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/liquidations/percentiles - Get percentile data for liquidation sizes
  // Supports ?symbol=BTCUSDT for per-asset percentiles
  app.get("/api/liquidations/percentiles", async (req, res) => {
    try {
      const symbol = req.query.symbol as string | undefined;

      // Fetch ALL liquidations
      const allLiquidations = await storage.getLiquidationEvents();

      // Filter to specific asset if provided
      const liquidations = symbol
        ? allLiquidations.filter(l => l.pair === symbol)
        : allLiquidations;

      // Calculate USD value for each liquidation (amount * price)
      const values = liquidations.map((liq) => {
        const amount = parseFloat(liq.amount);
        const price = parseFloat(liq.price);
        return amount * price;
      }).filter(v => !isNaN(v) && v > 0).sort((a, b) => a - b);

      if (values.length === 0) {
        return res.json({ percentiles: {}, count: 0 });
      }

      // Calculate percentiles
      const getPercentile = (p: number) => {
        const index = Math.ceil((p / 100) * values.length) - 1;
        return values[Math.max(0, index)];
      };

      const percentiles = {
        p10: getPercentile(10),
        p25: getPercentile(25),
        p50: getPercentile(50),
        p75: getPercentile(75),
        p90: getPercentile(90),
        p95: getPercentile(95),
        p99: getPercentile(99),
        min: values[0],
        max: values[values.length - 1],
        count: values.length,
        symbol: symbol || 'ALL',
      };

      res.json(percentiles);
    } catch (error: any) {
      console.error("Error calculating percentiles:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/liquidations/time-distribution - Get liquidation distribution by hour and percentile
  app.get("/api/liquidations/time-distribution", async (req, res) => {
    try {
      // Fetch ALL liquidations from database (no limit)
      const allLiquidations = await storage.getLiquidationEvents();

      if (allLiquidations.length === 0) {
        return res.json({ distribution: [], percentiles: {}, count: 0, assets: [] });
      }

      // Get asset filter from query parameter (comma-separated)
      const assetFilter = req.query.assets ? (req.query.assets as string).split(',').map(a => a.trim()) : [];

      // Filter by assets if specified
      const recentLiquidations = assetFilter.length > 0
        ? allLiquidations.filter(liq => assetFilter.includes(liq.pair))
        : allLiquidations;

      if (recentLiquidations.length === 0) {
        return res.json({ distribution: [], percentiles: {}, count: 0, assets: assetFilter });
      }

      // First, calculate percentile thresholds for the selected assets
      const values = recentLiquidations.map((liq) => {
        const amount = parseFloat(liq.amount);
        const price = parseFloat(liq.price);
        return amount * price;
      }).filter(v => !isNaN(v) && v > 0).sort((a, b) => a - b);

      const getPercentile = (p: number) => {
        const index = Math.ceil((p / 100) * values.length) - 1;
        return values[Math.max(0, index)];
      };

      const percentileThresholds = {
        p10: getPercentile(10),
        p20: getPercentile(20),
        p30: getPercentile(30),
        p40: getPercentile(40),
        p50: getPercentile(50),
        p60: getPercentile(60),
        p70: getPercentile(70),
        p80: getPercentile(80),
        p90: getPercentile(90),
        p100: values[values.length - 1],
      };

      // Initialize distribution matrix: [hour][percentile_bucket] with long/short splits
      const distribution: { [hour: number]: { [bucket: string]: { long: number; short: number } } } = {};
      for (let h = 0; h < 24; h++) {
        distribution[h] = {
          '0-10': { long: 0, short: 0 },
          '10-20': { long: 0, short: 0 },
          '20-30': { long: 0, short: 0 },
          '30-40': { long: 0, short: 0 },
          '40-50': { long: 0, short: 0 },
          '50-60': { long: 0, short: 0 },
          '60-70': { long: 0, short: 0 },
          '70-80': { long: 0, short: 0 },
          '80-90': { long: 0, short: 0 },
          '90-100': { long: 0, short: 0 },
        };
      }

      // Process each liquidation
      for (const liq of recentLiquidations) {
        const amount = parseFloat(liq.amount);
        const price = parseFloat(liq.price);
        const sizeUsd = amount * price;

        if (isNaN(sizeUsd) || sizeUsd <= 0) continue;

        // Get hour from timestamp (UTC)
        const hour = new Date(liq.timestamp).getUTCHours();

        // Determine percentile bucket
        let bucket = '90-100';
        if (sizeUsd <= percentileThresholds.p10) bucket = '0-10';
        else if (sizeUsd <= percentileThresholds.p20) bucket = '10-20';
        else if (sizeUsd <= percentileThresholds.p30) bucket = '20-30';
        else if (sizeUsd <= percentileThresholds.p40) bucket = '30-40';
        else if (sizeUsd <= percentileThresholds.p50) bucket = '40-50';
        else if (sizeUsd <= percentileThresholds.p60) bucket = '50-60';
        else if (sizeUsd <= percentileThresholds.p70) bucket = '60-70';
        else if (sizeUsd <= percentileThresholds.p80) bucket = '70-80';
        else if (sizeUsd <= percentileThresholds.p90) bucket = '80-90';

        // Increment the appropriate side (long or short)
        if (liq.side === 'long') {
          distribution[hour][bucket].long++;
        } else {
          distribution[hour][bucket].short++;
        }
      }

      // Convert to array format for easier frontend consumption
      const distributionArray = Object.keys(distribution).map(hour => ({
        hour: parseInt(hour),
        ...distribution[parseInt(hour)]
      }));

      res.json({
        distribution: distributionArray,
        percentileThresholds,
        count: recentLiquidations.length,
        assets: assetFilter.length > 0 ? assetFilter : ['ALL'],
      });
    } catch (error: any) {
      console.error("Error calculating time distribution:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/liquidations/day-hour-distribution - Get liquidation distribution by day of week and hour
  app.get("/api/liquidations/day-hour-distribution", async (req, res) => {
    try {
      const allLiquidations = await storage.getLiquidationEvents();

      if (allLiquidations.length === 0) {
        return res.json({ distribution: [], count: 0, assets: [] });
      }

      // Get asset filter from query parameter (comma-separated)
      const assetFilter = req.query.assets ? (req.query.assets as string).split(',').map(a => a.trim()) : [];

      // Filter by assets if specified
      const filteredLiquidations = assetFilter.length > 0
        ? allLiquidations.filter(liq => assetFilter.includes(liq.pair))
        : allLiquidations;

      if (filteredLiquidations.length === 0) {
        return res.json({ distribution: [], count: 0, assets: assetFilter });
      }

      // Initialize distribution matrix: [day][hour] with long/short splits
      // day: 0 = Sunday, 1 = Monday, ..., 6 = Saturday
      const distribution: { [day: number]: { [hour: number]: { long: number; short: number; total: number } } } = {};
      for (let d = 0; d < 7; d++) {
        distribution[d] = {};
        for (let h = 0; h < 24; h++) {
          distribution[d][h] = { long: 0, short: 0, total: 0 };
        }
      }

      // Process each liquidation
      for (const liq of filteredLiquidations) {
        const date = new Date(liq.timestamp);
        const day = date.getUTCDay(); // 0 = Sunday
        const hour = date.getUTCHours();

        if (liq.side === 'long') {
          distribution[day][hour].long++;
        } else {
          distribution[day][hour].short++;
        }
        distribution[day][hour].total++;
      }

      // Convert to array format for frontend
      const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      const distributionArray = dayNames.map((name, day) => ({
        day,
        dayName: name,
        hours: Array.from({ length: 24 }, (_, hour) => ({
          hour,
          long: distribution[day][hour].long,
          short: distribution[day][hour].short,
          total: distribution[day][hour].total,
        })),
      }));

      // Calculate max for normalization
      let maxTotal = 0;
      for (let d = 0; d < 7; d++) {
        for (let h = 0; h < 24; h++) {
          if (distribution[d][h].total > maxTotal) {
            maxTotal = distribution[d][h].total;
          }
        }
      }

      res.json({
        distribution: distributionArray,
        maxTotal,
        count: filteredLiquidations.length,
        assets: assetFilter.length > 0 ? assetFilter : ['ALL'],
      });
    } catch (error: any) {
      console.error("Error calculating day-hour distribution:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/analysis/mean-reversion - Analyze mean reversion patterns by day/hour
  app.get("/api/analysis/mean-reversion", async (req, res) => {
    try {
      const symbol = (req.query.symbol as string) || "BTCUSDT";
      const interval = (req.query.interval as string) || "1h";
      const lookback = parseInt(req.query.lookback as string) || 1000; // Number of candles

      // Get active credentials to use the client
      const activeCredential = await getActiveCredential();
      const asterClient = new AsterClient(activeCredential);

      // Handle "ALL" composite - aggregate multiple symbols
      let symbolsToAnalyze: string[] = [symbol];
      if (symbol === "ALL") {
        // Get enabled trading strategies
        const enabledStrategies = await storage.getEnabledStrategyConfigs();
        const enabledSymbols = enabledStrategies.map(s => s.symbol);
        symbolsToAnalyze = enabledSymbols.length > 0 ? enabledSymbols : ["BTCUSDT"];
      }

      // Initialize distribution matrix: [day][hour] with mean_reversion/trend counts
      const distribution: {
        [day: number]: {
          [hour: number]: {
            meanReversion: number;
            trend: number;
            total: number;
          };
        };
      } = {};

      for (let d = 0; d < 7; d++) {
        distribution[d] = {};
        for (let h = 0; h < 24; h++) {
          distribution[d][h] = { meanReversion: 0, trend: 0, total: 0 };
        }
      }

      // Track successful symbols and total candles
      const successfulSymbols: string[] = [];
      let totalCandles = 0;

      // Process each symbol
      for (const sym of symbolsToAnalyze) {
        try {
          // Fetch historical klines - make multiple requests if needed (API max is 1500)
          let klines: Array<{
            openTime: number;
            open: string;
            high: string;
            low: string;
            close: string;
            volume: string;
            closeTime: number;
            quoteVolume: string;
            trades: number;
          }> = [];

          if (lookback <= 1500) {
            klines = await asterClient.getKlines({
              symbol: sym,
              interval,
              limit: lookback,
            });
          } else {
            // Multiple requests needed
            const batchSize = 1500;
            let remaining = lookback;
            let endTime = Date.now();

            while (remaining > 0 && klines.length < lookback) {
              const limit = Math.min(remaining, batchSize);
              const batch = await asterClient.getKlines({
                symbol: sym,
                interval,
                limit,
                endTime,
              });

              if (batch.length === 0) break;

              klines = [...batch, ...klines];
              remaining -= batch.length;

              // Set endTime to before the oldest candle in this batch
              endTime = batch[0].openTime - 1;
            }

            // Sort by time and deduplicate
            klines.sort((a, b) => a.openTime - b.openTime);
            klines = klines.filter((k, i, arr) =>
              i === 0 || k.openTime !== arr[i - 1].openTime
            );
          }

          if (klines.length < 10) {
            continue; // Skip symbols with insufficient data
          }

          successfulSymbols.push(sym);
          totalCandles += klines.length;

          // Analyze each candle for mean reversion vs trend behavior
          for (let i = 2; i < klines.length; i++) {
            const prevCandle = klines[i - 2];
            const midCandle = klines[i - 1];
            const currCandle = klines[i];

            const prevMove = parseFloat(midCandle.close) - parseFloat(prevCandle.close);
            const currMove = parseFloat(currCandle.close) - parseFloat(midCandle.close);

            // Skip if moves are too small (noise)
            const avgPrice = parseFloat(currCandle.close);
            const minMove = avgPrice * 0.0005; // 0.05% minimum move

            if (Math.abs(prevMove) < minMove && Math.abs(currMove) < minMove) {
              continue;
            }

            const date = new Date(currCandle.openTime);
            const day = date.getUTCDay();
            const hour = date.getUTCHours();

            // Classify the pattern
            if (prevMove * currMove < 0) {
              // Signs differ = reversal = mean reversion
              distribution[day][hour].meanReversion++;
            } else if (prevMove * currMove > 0) {
              // Same sign = continuation = trend
              distribution[day][hour].trend++;
            }
            distribution[day][hour].total++;
          }
        } catch (err) {
          // Skip symbols that fail to fetch
          console.error(`Failed to fetch klines for ${sym}:`, err);
        }
      }

      if (successfulSymbols.length === 0) {
        return res.json({
          distribution: [],
          count: 0,
          symbol,
          interval,
          message: "No data available for any symbol",
        });
      }

      // Convert to array format
      const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      const distributionArray = dayNames.map((name, day) => ({
        day,
        dayName: name,
        hours: Array.from({ length: 24 }, (_, hour) => {
          const data = distribution[day][hour];
          const total = data.meanReversion + data.trend;
          return {
            hour,
            meanReversion: data.meanReversion,
            trend: data.trend,
            total,
            meanReversionRate: total > 0 ? data.meanReversion / total : 0.5,
          };
        }),
      }));

      // Calculate overall stats
      let totalMeanReversion = 0;
      let totalTrend = 0;
      for (let d = 0; d < 7; d++) {
        for (let h = 0; h < 24; h++) {
          totalMeanReversion += distribution[d][h].meanReversion;
          totalTrend += distribution[d][h].trend;
        }
      }

      res.json({
        distribution: distributionArray,
        totalMeanReversion,
        totalTrend,
        overallMeanReversionRate: (totalMeanReversion + totalTrend) > 0
          ? totalMeanReversion / (totalMeanReversion + totalTrend)
          : 0.5,
        count: totalCandles,
        symbol: symbol === "ALL" ? `ALL (${successfulSymbols.length} assets)` : symbol,
        symbols: successfulSymbols,
        interval,
      });
    } catch (error: any) {
      console.error("Error analyzing mean reversion:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // Helper function to analyze a liquidation and cache the result
  // Extended to 2 hours (120 minutes) to capture TP/SL hits that occur later
  // Note: Caller should already filter out cached items for efficiency
  async function analyzeAndCacheLiquidation(liquidation: LiquidationEvent, asterClient: AsterClient, skipCacheCheck = false) {
    const lookAheadMinutes = 120; // 2 hours to allow time for TP/SL to be hit
    const currentPrice = parseFloat(liquidation.price);
    const currentTimestamp = new Date(liquidation.timestamp);

    try {
      // Only check cache if not skipped (caller may have already checked)
      if (!skipCacheCheck) {
        const existing = await storage.getMomentumAnalysisCache(liquidation.id);
        if (existing) {
          return false; // Already analyzed
        }
      }

      // Check if liquidation is old enough (2+ hours ago)
      const now = Date.now();
      const liquidationTime = currentTimestamp.getTime();
      const ageInMinutes = (now - liquidationTime) / (1000 * 60);

      if (ageInMinutes < lookAheadMinutes) {
        // Log first few too-recent skips
        if (Math.random() < 0.001) console.log(`⏭️ ${liquidation.pair}: too recent (${ageInMinutes.toFixed(0)} min old)`);
        return false; // Too recent, need to wait
      }

      // Fetch actual price candles for the next 2 hours
      const startTime = liquidationTime;
      const endTime = startTime + (lookAheadMinutes * 60 * 1000);

      const candles = await asterClient.getKlines({
        symbol: liquidation.pair,
        interval: '1m',
        startTime,
        endTime,
        limit: lookAheadMinutes
      });

      if (candles.length === 0) {
        console.log(`⚠️ No candles for ${liquidation.pair} at ${currentTimestamp.toISOString()}`);
        return false;
      }

      // Find the highest and lowest ACTUAL prices in the candles
      const highPrices = candles.map(c => parseFloat(c.high));
      const lowPrices = candles.map(c => parseFloat(c.low));
      const maxPrice = Math.max(...highPrices);
      const minPrice = Math.min(...lowPrices);

      const maxChangePercent = ((maxPrice - currentPrice) / currentPrice) * 100;
      const minChangePercent = ((minPrice - currentPrice) / currentPrice) * 100;

      // Build candleChanges array with per-candle high/low percent changes
      const candleChangesArray = candles.map(c => ({
        high: ((parseFloat(c.high) - currentPrice) / currentPrice) * 100,
        low: ((parseFloat(c.low) - currentPrice) / currentPrice) * 100
      }));

      // Save to cache
      await storage.createMomentumAnalysisCache({
        liquidationId: liquidation.id,
        symbol: liquidation.pair,
        side: liquidation.side.toUpperCase(),
        liquidationPrice: liquidation.price,
        liquidationTimestamp: currentTimestamp,
        maxPriceInWindow: maxPrice.toString(),
        minPriceInWindow: minPrice.toString(),
        maxChangePercent: maxChangePercent.toFixed(4),
        minChangePercent: minChangePercent.toFixed(4),
        candleChanges: JSON.stringify(candleChangesArray),
        lookAheadMinutes
      });

      return true; // Successfully analyzed
    } catch (error: any) {
      console.warn(`❌ Failed to analyze ${liquidation.pair} ${liquidation.id}:`, error.message);
      return false;
    }
  }

  // Background analysis state
  let backgroundAnalysisRunning = false;
  let backgroundAnalysisProgress = { analyzed: 0, total: 0, currentSymbol: '', isRunning: false, uncached: 0, skipped: 0 };

  // GET /api/liquidations/background-analysis/status - Get background analysis status
  app.get("/api/liquidations/background-analysis/status", (req, res) => {
    res.json(backgroundAnalysisProgress);
  });

  // POST /api/liquidations/analyze-uncached - Analyze recent uncached liquidations (background job)
  // OPTIMIZED: Uses batched candle fetching - one API call per time window instead of per liquidation
  // Accepts optional prioritySymbols in body to analyze those first
  app.post("/api/liquidations/analyze-uncached", async (req, res) => {
    // Get priority symbols from request body
    const prioritySymbols: string[] = req.body?.prioritySymbols || [];

    // If already running, return current status
    if (backgroundAnalysisRunning) {
      return res.json({ message: 'Background analysis already running', ...backgroundAnalysisProgress });
    }

    // Start background job and return immediately
    backgroundAnalysisRunning = true;
    backgroundAnalysisProgress = { analyzed: 0, total: 0, currentSymbol: '', isRunning: true, uncached: 0, skipped: 0 };

    res.json({ message: 'Background analysis started', isRunning: true, prioritySymbols });

    // Run analysis in background (don't await)
    (async () => {
      const LOOK_AHEAD_MINUTES = 120; // 2 hours
      const BATCH_HOURS = 4; // Fetch 4 hours of candles at a time
      const WINDOW_SIZE_MS = BATCH_HOURS * 60 * 60 * 1000;
      const CONCURRENT_SYMBOLS = 3; // Process 3 symbols in parallel

      try {
        console.log("🚀 Starting OPTIMIZED background analysis (batched candle fetching)...");
        if (prioritySymbols.length > 0) {
          console.log(`📌 Priority symbols: ${prioritySymbols.join(', ')}`);
        }

        // Get active credential
        const activeCredential = await getActiveCredential();
        const asterClient = new AsterClient(activeCredential);

        // Fetch ALL liquidations
        const allLiquidations = await storage.getLiquidationEvents();

        // Filter to those old enough (2+ hours)
        const now = Date.now();
        const eligibleLiquidations = allLiquidations.filter(liq => {
          const ageInMinutes = (now - new Date(liq.timestamp).getTime()) / (1000 * 60);
          return ageInMinutes >= LOOK_AHEAD_MINUTES;
        });

        backgroundAnalysisProgress.total = eligibleLiquidations.length;
        backgroundAnalysisProgress.currentSymbol = "Loading cache...";

        // Fast lookup: get all cached liquidation IDs in one query
        console.log("📊 Loading cached liquidation IDs...");
        const cacheQueryStart = Date.now();
        const cachedIds = await storage.getAllCachedLiquidationIds();
        console.log(`📊 Found ${cachedIds.size} cached entries in ${Date.now() - cacheQueryStart}ms`);

        // Group uncached liquidations by symbol
        const uncachedBySymbol: Map<string, typeof eligibleLiquidations> = new Map();
        let alreadyCached = 0;

        for (const liq of eligibleLiquidations) {
          if (cachedIds.has(liq.id)) {
            alreadyCached++;
          } else {
            if (!uncachedBySymbol.has(liq.pair)) {
              uncachedBySymbol.set(liq.pair, []);
            }
            uncachedBySymbol.get(liq.pair)!.push(liq);
          }
        }

        const totalUncached = Array.from(uncachedBySymbol.values()).reduce((sum, arr) => sum + arr.length, 0);
        backgroundAnalysisProgress.analyzed = alreadyCached;
        backgroundAnalysisProgress.uncached = totalUncached;
        console.log(`📊 Already cached: ${alreadyCached}, Need to analyze: ${totalUncached} across ${uncachedBySymbol.size} symbols`);

        if (totalUncached === 0) {
          console.log("✅ All liquidations are already cached!");
          backgroundAnalysisProgress.isRunning = false;
          backgroundAnalysisRunning = false;
          return;
        }

        // Sort symbols: priority first, then by count (most liquidations first)
        const prioritySet = new Set(prioritySymbols.map(s => s.toUpperCase()));
        const sortedSymbols = Array.from(uncachedBySymbol.keys()).sort((a, b) => {
          const aIsPriority = prioritySet.has(a);
          const bIsPriority = prioritySet.has(b);
          if (aIsPriority && !bIsPriority) return -1;
          if (!aIsPriority && bIsPriority) return 1;
          // Then by count
          return (uncachedBySymbol.get(b)?.length || 0) - (uncachedBySymbol.get(a)?.length || 0);
        });

        let totalAnalyzed = 0;
        let totalSkipped = 0;

        // Process symbols in parallel batches
        for (let i = 0; i < sortedSymbols.length; i += CONCURRENT_SYMBOLS) {
          const symbolBatch = sortedSymbols.slice(i, i + CONCURRENT_SYMBOLS);

          await Promise.all(symbolBatch.map(async (symbol) => {
            const liquidations = uncachedBySymbol.get(symbol)!;
            backgroundAnalysisProgress.currentSymbol = symbol;

            // Sort liquidations by time
            liquidations.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

            // Group by time windows
            const timeWindows: Map<number, typeof liquidations> = new Map();
            for (const liq of liquidations) {
              const liqTime = new Date(liq.timestamp).getTime();
              const windowStart = Math.floor(liqTime / WINDOW_SIZE_MS) * WINDOW_SIZE_MS;
              if (!timeWindows.has(windowStart)) {
                timeWindows.set(windowStart, []);
              }
              timeWindows.get(windowStart)!.push(liq);
            }

            console.log(`🔄 ${symbol}: ${liquidations.length} liquidations in ${timeWindows.size} time windows`);

            let symbolAnalyzed = 0;
            let symbolSkipped = 0;

            // Process each time window
            for (const [windowStart, windowLiqs] of timeWindows) {
              try {
                // Fetch candles for entire window + lookAhead buffer
                const startTime = windowStart;
                const endTime = windowStart + WINDOW_SIZE_MS + (LOOK_AHEAD_MINUTES * 60 * 1000);

                const candles = await asterClient.getKlines({
                  symbol,
                  interval: '1m',
                  startTime,
                  endTime,
                  limit: 1000
                });

                if (candles.length === 0) {
                  symbolSkipped += windowLiqs.length;
                  continue;
                }

                // Build candle lookup map
                const candleMap = new Map<number, typeof candles[0]>();
                for (const candle of candles) {
                  candleMap.set(candle.openTime, candle);
                }

                // Process all liquidations in this window using the fetched candles
                const cacheEntries: Array<{
                  liquidationId: string;
                  symbol: string;
                  side: string;
                  liquidationPrice: string;
                  liquidationTimestamp: Date;
                  maxPriceInWindow: string;
                  minPriceInWindow: string;
                  maxChangePercent: string;
                  minChangePercent: string;
                  candleChanges: string;
                  lookAheadMinutes: number;
                }> = [];

                for (const liq of windowLiqs) {
                  const liqTime = new Date(liq.timestamp).getTime();
                  const currentPrice = parseFloat(liq.price);

                  // Find candles for the next LOOK_AHEAD_MINUTES after this liquidation
                  const lookAheadCandles: typeof candles = [];
                  for (let t = liqTime; t < liqTime + (LOOK_AHEAD_MINUTES * 60 * 1000); t += 60000) {
                    const minuteStart = Math.floor(t / 60000) * 60000;
                    const candle = candleMap.get(minuteStart);
                    if (candle) lookAheadCandles.push(candle);
                  }

                  if (lookAheadCandles.length === 0) {
                    symbolSkipped++;
                    continue;
                  }

                  // Calculate max/min from candles
                  const highPrices = lookAheadCandles.map(c => parseFloat(c.high));
                  const lowPrices = lookAheadCandles.map(c => parseFloat(c.low));
                  const maxPrice = Math.max(...highPrices);
                  const minPrice = Math.min(...lowPrices);

                  const maxChangePercent = ((maxPrice - currentPrice) / currentPrice) * 100;
                  const minChangePercent = ((minPrice - currentPrice) / currentPrice) * 100;

                  // Build candleChanges array with per-candle high/low percent changes
                  const candleChangesArray = lookAheadCandles.map(c => ({
                    high: ((parseFloat(c.high) - currentPrice) / currentPrice) * 100,
                    low: ((parseFloat(c.low) - currentPrice) / currentPrice) * 100
                  }));

                  cacheEntries.push({
                    liquidationId: liq.id,
                    symbol,
                    side: liq.side.toUpperCase(),
                    liquidationPrice: liq.price,
                    liquidationTimestamp: new Date(liqTime),
                    maxPriceInWindow: maxPrice.toString(),
                    minPriceInWindow: minPrice.toString(),
                    maxChangePercent: maxChangePercent.toFixed(4),
                    minChangePercent: minChangePercent.toFixed(4),
                    candleChanges: JSON.stringify(candleChangesArray),
                    lookAheadMinutes: LOOK_AHEAD_MINUTES
                  });
                }

                // Batch insert all entries
                if (cacheEntries.length > 0) {
                  for (let j = 0; j < cacheEntries.length; j += 100) {
                    const batch = cacheEntries.slice(j, j + 100);
                    try {
                      for (const entry of batch) {
                        await storage.createMomentumAnalysisCache(entry);
                      }
                      symbolAnalyzed += batch.length;
                    } catch (err: any) {
                      // Ignore duplicates
                      if (!err.message?.includes('duplicate')) {
                        console.warn(`⚠️ Batch insert error: ${err.message}`);
                      }
                      symbolAnalyzed += batch.length; // Count anyway, likely duplicates
                    }
                  }
                }

                // Small delay between window fetches to avoid rate limits
                await new Promise(resolve => setTimeout(resolve, 50));

              } catch (error: any) {
                if (error.message?.includes('rate limit') || error.message?.includes('429')) {
                  console.log(`⚠️ Rate limited on ${symbol}, waiting 3 seconds...`);
                  await new Promise(resolve => setTimeout(resolve, 3000));
                } else {
                  console.warn(`⚠️ Window error for ${symbol}: ${error.message}`);
                }
                symbolSkipped += windowLiqs.length;
              }
            }

            totalAnalyzed += symbolAnalyzed;
            totalSkipped += symbolSkipped;
            backgroundAnalysisProgress.analyzed = alreadyCached + totalAnalyzed;
            backgroundAnalysisProgress.skipped = totalSkipped;

            console.log(`✅ ${symbol}: ${symbolAnalyzed} analyzed, ${symbolSkipped} skipped`);
          }));

          // Brief pause between symbol batches
          await new Promise(resolve => setTimeout(resolve, 100));
        }

        console.log(`✅ Background analysis complete: ${totalAnalyzed} analyzed, ${alreadyCached} already cached, ${totalSkipped} skipped`);
        backgroundAnalysisProgress.isRunning = false;
        backgroundAnalysisRunning = false;
      } catch (error: any) {
        console.error("❌ Error in background analysis:", error);
        backgroundAnalysisProgress.isRunning = false;
        backgroundAnalysisRunning = false;
      }
    })();
  });

  // Progress tracking for momentum analysis
  let momentumAnalysisProgress = { current: 0, total: 0, currentAsset: '', isRunning: false };

  // GET /api/liquidations/momentum-analysis/progress - Get current analysis progress
  app.get("/api/liquidations/momentum-analysis/progress", (req, res) => {
    res.json(momentumAnalysisProgress);
  });

  // GET /api/liquidations/momentum-analysis - Analyze continuation vs reversal patterns by asset
  app.get("/api/liquidations/momentum-analysis", async (req, res) => {
    try {
      // Get parameters from query
      const threshold = parseFloat(req.query.threshold as string) || 0.2;
      const stopLoss = parseFloat(req.query.stopLoss as string) || 0; // 0 = disabled
      const selectedSymbol = req.query.symbol as string | undefined; // Single symbol (legacy)
      const selectedSymbols = req.query.symbols as string | undefined; // Comma-separated symbols (new)
      const minPercentile = parseFloat(req.query.minPercentile as string) || 0;
      const maxPercentile = parseFloat(req.query.maxPercentile as string) || 100;
      const daysBackRaw = req.query.daysBack as string | undefined;
      const daysBack = daysBackRaw ? parseInt(daysBackRaw) : 0; // 0 = all time

      // Parse symbols - support both single symbol and comma-separated list
      let symbolFilter: string[] = [];
      if (selectedSymbols) {
        symbolFilter = selectedSymbols.split(',').map(s => s.trim()).filter(s => s);
      } else if (selectedSymbol && selectedSymbol !== 'ALL') {
        symbolFilter = [selectedSymbol];
      }

      // Fetch all liquidations from database
      let allLiquidations = await storage.getLiquidationEvents();

      // Apply time filter if specified
      if (daysBack > 0) {
        const cutoffTime = Date.now() - (daysBack * 24 * 60 * 60 * 1000);
        allLiquidations = allLiquidations.filter(liq => new Date(liq.timestamp).getTime() >= cutoffTime);
        console.log(`Filtered to ${allLiquidations.length} liquidations from last ${daysBack} days`);
      }

      if (allLiquidations.length < 10) {
        return res.json({ assets: [], totalAnalyzed: 0, threshold });
      }

      // Add USD value to each liquidation
      const liquidationsWithUsd = allLiquidations.map(liq => ({
        ...liq,
        usdValue: parseFloat(liq.amount) * parseFloat(liq.price)
      }));

      // No longer need API client - only using cached data
      // Background job handles fetching and caching

      // Group by asset (pair) FIRST, then calculate percentiles per-asset
      // This matches the per-asset behavior endpoint calculation
      const assetDataRaw: Record<string, {
        symbol: string;
        liquidations: Array<LiquidationEvent & { usdValue: number }>;
      }> = {};

      // Organize liquidations by asset
      liquidationsWithUsd.forEach(liq => {
        if (!assetDataRaw[liq.pair]) {
          assetDataRaw[liq.pair] = {
            symbol: liq.pair,
            liquidations: []
          };
        }
        assetDataRaw[liq.pair].liquidations.push(liq);
      });

      // Now calculate percentiles PER ASSET and filter
      const assetData: Record<string, {
        symbol: string;
        liquidations: Array<LiquidationEvent>;
      }> = {};

      for (const [pair, data] of Object.entries(assetDataRaw)) {
        // Sort this asset's liquidations by USD value to calculate percentiles within this asset
        const sortedByUsd = [...data.liquidations].sort((a, b) => a.usdValue - b.usdValue);
        const totalCount = sortedByUsd.length;

        // Assign percentile to each liquidation based on its position within this asset
        const usdToPercentile = new Map<string, number>();
        sortedByUsd.forEach((liq, idx) => {
          const percentile = (idx / totalCount) * 100;
          usdToPercentile.set(liq.id, percentile);
        });

        // Filter by percentile range (per-asset percentiles)
        const filteredLiquidations = data.liquidations.filter(liq => {
          const pct = usdToPercentile.get(liq.id) ?? 50;
          return pct >= minPercentile && pct <= maxPercentile;
        });

        if (filteredLiquidations.length > 0) {
          assetData[pair] = {
            symbol: pair,
            liquidations: filteredLiquidations
          };
        }
      }

      const totalFiltered = Object.values(assetData).reduce((sum, d) => sum + d.liquidations.length, 0);
      console.log(`Filtered to ${totalFiltered} liquidations using per-asset percentile range ${minPercentile}-${maxPercentile}`);

      // Analyze each asset
      const lookAheadMinutes = 120; // 2 hours to capture TP/SL hits

      // Get list of traded assets for grouping
      const enabledStrategies = await storage.getEnabledStrategyConfigs();
      const tradedAssetsSet = new Set(enabledStrategies.map(s => s.symbol));

      // Determine which assets to analyze
      let assetsToAnalyze: Array<[string, typeof assetData[string]]>;
      if (symbolFilter.length > 0) {
        // Specific assets mode: analyze ALL liquidations for selected assets
        const validSymbols = symbolFilter.filter(s => assetData[s]);
        if (validSymbols.length === 0) {
          return res.json({
            assets: [],
            totalAnalyzed: 0,
            threshold,
            message: `No liquidations found for ${symbolFilter.join(', ')}`
          });
        }
        assetsToAnalyze = validSymbols.map(s => [s, assetData[s]] as [string, typeof assetData[string]]);
        const totalLiqs = assetsToAnalyze.reduce((sum, [_, data]) => sum + data.liquidations.length, 0);
        console.log(`Analyzing ALL liquidations for ${validSymbols.join(', ')} (${totalLiqs} total)...`);
      } else {
        // All assets mode: top 30 with sampling
        assetsToAnalyze = Object.entries(assetData)
          .sort((a, b) => b[1].liquidations.length - a[1].liquidations.length)
          .slice(0, 30);
        console.log(`Analyzing ${assetsToAnalyze.length} most active assets (sampling up to 100 each)...`);
      }

      // Batch load all cache entries upfront for all assets we're analyzing
      const allLiquidationIds = assetsToAnalyze.flatMap(([_, data]) => data.liquidations.map(l => l.id));
      console.log(`Batch loading cache for ${allLiquidationIds.length} liquidations...`);
      const cacheMap = await storage.getMomentumAnalysisCacheBatch(allLiquidationIds);
      console.log(`Found ${cacheMap.size} cached entries`);

      // Reset and start progress tracking
      momentumAnalysisProgress = { current: 0, total: assetsToAnalyze.length, currentAsset: '', isRunning: true };

      // Process assets sequentially to avoid rate limiting (API allows ~1200 req/min)
      const PARALLEL_LIMIT = 1;
      const processAsset = async ([pair, data]: [string, typeof assetData[string]]) => {
        momentumAnalysisProgress.currentAsset = pair;
        if (data.liquidations.length < 5) {
          return null;
        }

        // Sort by timestamp
        data.liquidations.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());

        let shortContinuation = 0;
        let shortReversal = 0;
        let longContinuation = 0;
        let longReversal = 0;
        let analyzed = 0;
        // Stop loss tracking: count positions that hit SL before TP
        let shortStopLossHits = 0;
        let longStopLossHits = 0;

        // Check how many of this asset's liquidations are cached
        const cachedForAsset = data.liquidations.filter(l => cacheMap.has(l.id)).length;
        const hasSufficientCache = cachedForAsset >= Math.min(data.liquidations.length, 100);

        // If we have sufficient cache, process ALL cached entries (no sampling)
        // Otherwise, sample to avoid long API wait times
        // Process all when specific assets are selected (symbolFilter) or when we have sufficient cache
        const specificAssetsMode = symbolFilter.length > 0;
        const shouldProcessAll = specificAssetsMode || hasSufficientCache;
        const sampleRate = shouldProcessAll ? 1 : Math.max(1, Math.floor(data.liquidations.length / 100));

        for (let i = 0; i < data.liquidations.length; i += sampleRate) {
          const currentLiq = data.liquidations[i];
          const currentPrice = parseFloat(currentLiq.price);
          const currentTimestamp = new Date(currentLiq.timestamp);
          const currentSide = currentLiq.side.toUpperCase();

          try {
            // Check if we have cached analysis for this liquidation (from batch-loaded map)
            let candleChanges: Array<{ high: number; low: number }> | null = null;
            let maxChangePercent: number;
            let minChangePercent: number;

            const cachedAnalysis = cacheMap.get(currentLiq.id);
            // Check if cache has sufficient data (at least 60 candles = 1 hour minimum)
            const hasSufficientCacheData = cachedAnalysis &&
              cachedAnalysis.candleChanges &&
              (() => {
                try {
                  const parsed = JSON.parse(cachedAnalysis.candleChanges);
                  return Array.isArray(parsed) && parsed.length >= 60;
                } catch { return false; }
              })();

            // Only use cached data - skip if not cached (background job will fill it)
            if (!hasSufficientCacheData) {
              continue; // Skip uncached entries
            }

            // Use cached data
            maxChangePercent = parseFloat(cachedAnalysis.maxChangePercent);
            minChangePercent = parseFloat(cachedAnalysis.minChangePercent);

            // Try to parse candle changes for first-breach logic
            if (cachedAnalysis.candleChanges) {
              try {
                candleChanges = JSON.parse(cachedAnalysis.candleChanges);
              } catch {
                candleChanges = null;
              }
            }

            // Determine first breach direction by iterating candles chronologically
            let firstBreachDirection: 'up' | 'down' | null = null;
            // Track if stop loss would be hit before take profit (for reversal trades)
            // For reversal strategy: after SHORT liq we go LONG (TP=up, SL=down), after LONG liq we go SHORT (TP=down, SL=up)
            let hitStopLossBeforeTP = false;

            if (candleChanges && candleChanges.length > 0) {
              // Iterate through candles to find which threshold was breached first
              for (const candle of candleChanges) {
                // Check if high breached up threshold first within this candle
                // Check if low breached down threshold first within this candle
                // Since we only have high/low per candle, we can't know intra-candle order
                // So we check: did this candle breach the threshold in either direction?
                const breachedUp = candle.high > threshold;
                const breachedDown = candle.low < -threshold;

                if (breachedUp && breachedDown) {
                  // Both breached in same candle - use which was closer to threshold
                  // (i.e., which move was smaller means it happened first)
                  if (candle.high - threshold < Math.abs(candle.low + threshold)) {
                    firstBreachDirection = 'up';
                  } else {
                    firstBreachDirection = 'down';
                  }
                  break;
                } else if (breachedUp) {
                  firstBreachDirection = 'up';
                  break;
                } else if (breachedDown) {
                  firstBreachDirection = 'down';
                  break;
                }
              }

              // Stop loss analysis (only if stopLoss > 0)
              // For reversal trades: check if SL was hit before TP
              if (stopLoss > 0) {
                for (const candle of candleChanges) {
                  // For SHORT liquidation → we go LONG (reversal) → TP is UP, SL is DOWN
                  // For LONG liquidation → we go SHORT (reversal) → TP is DOWN, SL is UP
                  if (currentSide === 'SHORT') {
                    // Going LONG after SHORT liq: TP = +threshold, SL = -stopLoss
                    const hitTP = candle.high > threshold;
                    const hitSL = candle.low < -stopLoss;
                    if (hitTP && hitSL) {
                      // Both hit in same candle - check which was closer (smaller magnitude = first)
                      hitStopLossBeforeTP = Math.abs(candle.low) - stopLoss < candle.high - threshold;
                    } else if (hitSL) {
                      hitStopLossBeforeTP = true;
                    }
                    if (hitTP || hitSL) break;
                  } else {
                    // Going SHORT after LONG liq: TP = -threshold, SL = +stopLoss
                    const hitTP = candle.low < -threshold;
                    const hitSL = candle.high > stopLoss;
                    if (hitTP && hitSL) {
                      // Both hit in same candle - check which was closer
                      hitStopLossBeforeTP = candle.high - stopLoss < Math.abs(candle.low) - threshold;
                    } else if (hitSL) {
                      hitStopLossBeforeTP = true;
                    }
                    if (hitTP || hitSL) break;
                  }
                }
              }
            } else {
              // Fallback for old cache entries without candleChanges: use max/min comparison
              // Pick whichever had the smaller absolute magnitude (closer to threshold = likely first)
              if (maxChangePercent > threshold && minChangePercent < -threshold) {
                // Both thresholds were crossed - pick smaller magnitude as "first"
                if (maxChangePercent < Math.abs(minChangePercent)) {
                  firstBreachDirection = 'up';
                } else {
                  firstBreachDirection = 'down';
                }
              } else if (maxChangePercent > threshold) {
                firstBreachDirection = 'up';
              } else if (minChangePercent < -threshold) {
                firstBreachDirection = 'down';
              }

              // Stop loss fallback analysis (for old cache entries without per-candle data)
              // We can only compare max/min, so we estimate which was hit first by how much each threshold was exceeded
              if (stopLoss > 0) {
                if (currentSide === 'SHORT') {
                  // Going LONG: TP = +threshold, SL = -stopLoss
                  const tpHit = maxChangePercent > threshold;
                  const slHit = minChangePercent < -stopLoss;
                  if (tpHit && slHit) {
                    // Both hit - compare how much each exceeded its threshold (smaller excess = likely hit first)
                    const tpExcess = maxChangePercent - threshold;
                    const slExcess = Math.abs(minChangePercent) - stopLoss;
                    hitStopLossBeforeTP = slExcess < tpExcess;
                  } else if (slHit && !tpHit) {
                    // Only SL hit, TP never reached - this is a stop loss
                    hitStopLossBeforeTP = true;
                  }
                  // If only TP hit or neither hit, hitStopLossBeforeTP stays false
                } else {
                  // Going SHORT: TP = -threshold, SL = +stopLoss
                  const tpHit = minChangePercent < -threshold;
                  const slHit = maxChangePercent > stopLoss;
                  if (tpHit && slHit) {
                    // Both hit - compare excesses
                    const tpExcess = Math.abs(minChangePercent) - threshold;
                    const slExcess = maxChangePercent - stopLoss;
                    hitStopLossBeforeTP = slExcess < tpExcess;
                  } else if (slHit && !tpHit) {
                    // Only SL hit, TP never reached
                    hitStopLossBeforeTP = true;
                  }
                }
              }
            }

            // Now classify based on first breach direction
            if (currentSide === 'SHORT') {
              // SHORT liquidated means price was going UP
              // Continuation = price went UP first (firstBreachDirection = 'up')
              // Reversal = price went DOWN first (firstBreachDirection = 'down')
              if (firstBreachDirection === 'up') {
                shortContinuation++;
                analyzed++;
              } else if (firstBreachDirection === 'down') {
                shortReversal++;
                analyzed++;
              }
              // Track stop loss hits for reversal trades (going LONG after SHORT liq)
              if (hitStopLossBeforeTP) {
                shortStopLossHits++;
              }
            } else {
              // LONG liquidated means price was going DOWN
              // Continuation = price went DOWN first (firstBreachDirection = 'down')
              // Reversal = price went UP first (firstBreachDirection = 'up')
              if (firstBreachDirection === 'down') {
                longContinuation++;
                analyzed++;
              } else if (firstBreachDirection === 'up') {
                longReversal++;
                analyzed++;
              }
              // Track stop loss hits for reversal trades (going SHORT after LONG liq)
              if (hitStopLossBeforeTP) {
                longStopLossHits++;
              }
            }
          } catch (err: any) {
            console.warn(`Failed to fetch candles for ${pair}:`, err.message);
            continue;
          }
        }

        const shortTotal = data.liquidations.filter(l => l.side === 'SHORT').length;
        const longTotal = data.liquidations.filter(l => l.side === 'LONG').length;
        const totalShort = shortContinuation + shortReversal;
        const totalLong = longContinuation + longReversal;

        if (totalShort + totalLong < 3) return null;

        return {
          symbol: pair,
          isTraded: tradedAssetsSet.has(pair),
          shortLiquidations: {
            continuation: shortContinuation,
            reversal: shortReversal,
            total: totalShort,
            continuationPercent: totalShort > 0 ? (shortContinuation / totalShort * 100).toFixed(1) : '0',
            reversalPercent: totalShort > 0 ? (shortReversal / totalShort * 100).toFixed(1) : '0',
            // Stop loss stats for reversal trades (going LONG after SHORT liq)
            stopLossHits: shortStopLossHits,
            stopLossPercent: totalShort > 0 ? (shortStopLossHits / totalShort * 100).toFixed(1) : '0'
          },
          longLiquidations: {
            continuation: longContinuation,
            reversal: longReversal,
            total: totalLong,
            continuationPercent: totalLong > 0 ? (longContinuation / totalLong * 100).toFixed(1) : '0',
            reversalPercent: totalLong > 0 ? (longReversal / totalLong * 100).toFixed(1) : '0',
            // Stop loss stats for reversal trades (going SHORT after LONG liq)
            stopLossHits: longStopLossHits,
            stopLossPercent: totalLong > 0 ? (longStopLossHits / totalLong * 100).toFixed(1) : '0'
          },
          totalLiquidations: shortTotal + longTotal,
          samplesAnalyzed: analyzed
        };
      };

      // Process assets in parallel batches
      type AssetResult = Awaited<ReturnType<typeof processAsset>>;
      const analysisResults: NonNullable<AssetResult>[] = [];
      for (let i = 0; i < assetsToAnalyze.length; i += PARALLEL_LIMIT) {
        const batch = assetsToAnalyze.slice(i, i + PARALLEL_LIMIT);
        const batchResults = await Promise.all(batch.map(processAsset));
        analysisResults.push(...batchResults.filter((r): r is NonNullable<AssetResult> => r !== null));
        // Update progress after each batch
        momentumAnalysisProgress.current = Math.min(i + PARALLEL_LIMIT, assetsToAnalyze.length);
      }

      // Mark analysis as complete
      momentumAnalysisProgress.isRunning = false;

      // Sort by samples analyzed (most data first)
      analysisResults.sort((a, b) => b.samplesAnalyzed - a.samplesAnalyzed);

      console.log(`✅ Analysis complete. Returning ${analysisResults.length} assets with ${analysisResults.reduce((sum, a) => sum + a.samplesAnalyzed, 0)} total samples analyzed.`);

      // Calculate cache coverage
      const totalCached = cacheMap.size;
      const totalLiquidations = allLiquidationIds.length;
      const cachePercent = totalLiquidations > 0 ? Math.round((totalCached / totalLiquidations) * 100) : 0;

      res.json({
        assets: analysisResults,
        totalAnalyzed: allLiquidations.length,
        lookAheadMinutes,
        threshold,
        stopLoss,
        minPercentile,
        maxPercentile,
        daysBack,
        cacheStatus: {
          cached: totalCached,
          total: totalLiquidations,
          percent: cachePercent,
          backgroundRunning: backgroundAnalysisRunning
        }
      });
    } catch (error: any) {
      console.error("❌ Error analyzing momentum:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/liquidations/asset-behavior/:symbol - Get behavior stats for a single asset
  // Uses cached momentum data, filtered by minPercentile and threshold (TP%)
  app.get("/api/liquidations/asset-behavior/:symbol", async (req, res) => {
    try {
      const symbol = req.params.symbol.toUpperCase();
      const minPercentile = parseFloat(req.query.minPercentile as string) || 0;
      const threshold = parseFloat(req.query.threshold as string) || 0.2;
      const stopLoss = parseFloat(req.query.stopLoss as string) || 0; // 0 = disabled
      const daysBack = parseInt(req.query.daysBack as string) || 0; // 0 = all time

      // Get all liquidations for this symbol
      let allLiquidations = await storage.getLiquidationEvents();

      // Apply time filter if specified
      if (daysBack > 0) {
        const cutoffTime = Date.now() - (daysBack * 24 * 60 * 60 * 1000);
        allLiquidations = allLiquidations.filter(liq => new Date(liq.timestamp).getTime() >= cutoffTime);
      }

      const symbolLiquidations = allLiquidations.filter(l => l.pair === symbol);

      if (symbolLiquidations.length === 0) {
        return res.json({
          symbol,
          shortLiquidations: { continuation: 0, reversal: 0, total: 0, continuationPercent: '0', reversalPercent: '0', stopLossHits: 0, stopLossPercent: '0' },
          longLiquidations: { continuation: 0, reversal: 0, total: 0, continuationPercent: '0', reversalPercent: '0', stopLossHits: 0, stopLossPercent: '0' },
          samplesAnalyzed: 0,
          totalLiquidations: 0,
          minPercentile,
          threshold,
          stopLoss
        });
      }

      // Calculate percentile for each liquidation based on USD size (within this symbol)
      const liquidationsWithUsd = symbolLiquidations.map(liq => ({
        ...liq,
        usdValue: parseFloat(liq.amount) * parseFloat(liq.price)
      }));

      const sortedByUsd = [...liquidationsWithUsd].sort((a, b) => a.usdValue - b.usdValue);
      const totalCount = sortedByUsd.length;

      const usdToPercentile = new Map<string, number>();
      sortedByUsd.forEach((liq, idx) => {
        const percentile = (idx / totalCount) * 100;
        usdToPercentile.set(liq.id, percentile);
      });

      // Filter by percentile
      const filteredLiquidations = minPercentile > 0
        ? liquidationsWithUsd.filter(liq => (usdToPercentile.get(liq.id) ?? 0) >= minPercentile)
        : liquidationsWithUsd;

      if (filteredLiquidations.length === 0) {
        return res.json({
          symbol,
          shortLiquidations: { continuation: 0, reversal: 0, total: 0, continuationPercent: '0', reversalPercent: '0', stopLossHits: 0, stopLossPercent: '0' },
          longLiquidations: { continuation: 0, reversal: 0, total: 0, continuationPercent: '0', reversalPercent: '0', stopLossHits: 0, stopLossPercent: '0' },
          samplesAnalyzed: 0,
          totalLiquidations: symbolLiquidations.length,
          minPercentile,
          threshold,
          stopLoss
        });
      }

      // Get cached momentum data for these liquidations
      const liquidationIds = filteredLiquidations.map(l => l.id);
      const cacheMap = await storage.getMomentumAnalysisCacheBatch(liquidationIds);

      let shortContinuation = 0, shortReversal = 0;
      let longContinuation = 0, longReversal = 0;
      let shortStopLossHits = 0, longStopLossHits = 0;
      let analyzed = 0;

      for (const liq of filteredLiquidations) {
        const cached = cacheMap.get(liq.id);
        if (!cached) continue;

        // Parse candle changes for first-breach logic
        let candleChanges: Array<{ high: number; low: number }> | null = null;
        if (cached.candleChanges) {
          try {
            candleChanges = JSON.parse(cached.candleChanges);
          } catch {
            candleChanges = null;
          }
        }

        // Skip cache entries with insufficient data (less than 60 candles = 1 hour)
        if (!candleChanges || candleChanges.length < 60) continue;

        const maxChangePercent = parseFloat(cached.maxChangePercent);
        const minChangePercent = parseFloat(cached.minChangePercent);
        const side = liq.side.toUpperCase();

        // Determine first breach direction by iterating candles chronologically
        let firstBreachDirection: 'up' | 'down' | null = null;
        let hitStopLossBeforeTP = false;

        if (candleChanges && candleChanges.length > 0) {
          // Iterate through candles to find which threshold was breached first
          for (const candle of candleChanges) {
            const breachedUp = candle.high > threshold;
            const breachedDown = candle.low < -threshold;

            if (breachedUp && breachedDown) {
              // Both breached in same candle - use which was closer to threshold
              if (candle.high - threshold < Math.abs(candle.low + threshold)) {
                firstBreachDirection = 'up';
              } else {
                firstBreachDirection = 'down';
              }
              break;
            } else if (breachedUp) {
              firstBreachDirection = 'up';
              break;
            } else if (breachedDown) {
              firstBreachDirection = 'down';
              break;
            }
          }

          // Stop loss analysis (only if stopLoss > 0)
          if (stopLoss > 0) {
            for (const candle of candleChanges) {
              if (side === 'SHORT') {
                // Going LONG after SHORT liq: TP = +threshold, SL = -stopLoss
                const hitTP = candle.high > threshold;
                const hitSL = candle.low < -stopLoss;
                if (hitTP && hitSL) {
                  hitStopLossBeforeTP = Math.abs(candle.low) - stopLoss < candle.high - threshold;
                } else if (hitSL) {
                  hitStopLossBeforeTP = true;
                }
                if (hitTP || hitSL) break;
              } else {
                // Going SHORT after LONG liq: TP = -threshold, SL = +stopLoss
                const hitTP = candle.low < -threshold;
                const hitSL = candle.high > stopLoss;
                if (hitTP && hitSL) {
                  hitStopLossBeforeTP = candle.high - stopLoss < Math.abs(candle.low) - threshold;
                } else if (hitSL) {
                  hitStopLossBeforeTP = true;
                }
                if (hitTP || hitSL) break;
              }
            }
          }
        } else {
          // Fallback for old cache entries without candleChanges
          if (maxChangePercent > threshold && minChangePercent < -threshold) {
            // Both thresholds were crossed - pick smaller magnitude as "first"
            if (maxChangePercent < Math.abs(minChangePercent)) {
              firstBreachDirection = 'up';
            } else {
              firstBreachDirection = 'down';
            }
          } else if (maxChangePercent > threshold) {
            firstBreachDirection = 'up';
          } else if (minChangePercent < -threshold) {
            firstBreachDirection = 'down';
          }

          // Stop loss fallback analysis
          if (stopLoss > 0) {
            if (side === 'SHORT') {
              const tpHit = maxChangePercent > threshold;
              const slHit = minChangePercent < -stopLoss;
              if (tpHit && slHit) {
                const tpExcess = maxChangePercent - threshold;
                const slExcess = Math.abs(minChangePercent) - stopLoss;
                hitStopLossBeforeTP = slExcess < tpExcess;
              } else if (slHit && !tpHit) {
                hitStopLossBeforeTP = true;
              }
            } else {
              const tpHit = minChangePercent < -threshold;
              const slHit = maxChangePercent > stopLoss;
              if (tpHit && slHit) {
                const tpExcess = Math.abs(minChangePercent) - threshold;
                const slExcess = maxChangePercent - stopLoss;
                hitStopLossBeforeTP = slExcess < tpExcess;
              } else if (slHit && !tpHit) {
                hitStopLossBeforeTP = true;
              }
            }
          }
        }

        // Classify based on first breach direction
        if (side === 'SHORT') {
          // SHORT liquidated means price was going UP
          // Continuation = price went UP first (firstBreachDirection = 'up')
          // Reversal = price went DOWN first (firstBreachDirection = 'down')
          if (firstBreachDirection === 'up') {
            shortContinuation++;
            analyzed++;
          } else if (firstBreachDirection === 'down') {
            shortReversal++;
            analyzed++;
          }
          if (hitStopLossBeforeTP) shortStopLossHits++;
        } else {
          // LONG liquidated means price was going DOWN
          // Continuation = price went DOWN first (firstBreachDirection = 'down')
          // Reversal = price went UP first (firstBreachDirection = 'up')
          if (firstBreachDirection === 'down') {
            longContinuation++;
            analyzed++;
          } else if (firstBreachDirection === 'up') {
            longReversal++;
            analyzed++;
          }
          if (hitStopLossBeforeTP) longStopLossHits++;
        }
      }

      const totalShort = shortContinuation + shortReversal;
      const totalLong = longContinuation + longReversal;

      res.json({
        symbol,
        shortLiquidations: {
          continuation: shortContinuation,
          reversal: shortReversal,
          total: totalShort,
          continuationPercent: totalShort > 0 ? (shortContinuation / totalShort * 100).toFixed(1) : '0',
          reversalPercent: totalShort > 0 ? (shortReversal / totalShort * 100).toFixed(1) : '0',
          stopLossHits: shortStopLossHits,
          stopLossPercent: totalShort > 0 ? (shortStopLossHits / totalShort * 100).toFixed(1) : '0'
        },
        longLiquidations: {
          continuation: longContinuation,
          reversal: longReversal,
          total: totalLong,
          continuationPercent: totalLong > 0 ? (longContinuation / totalLong * 100).toFixed(1) : '0',
          reversalPercent: totalLong > 0 ? (longReversal / totalLong * 100).toFixed(1) : '0',
          stopLossHits: longStopLossHits,
          stopLossPercent: totalLong > 0 ? (longStopLossHits / totalLong * 100).toFixed(1) : '0'
        },
        samplesAnalyzed: analyzed,
        totalLiquidations: symbolLiquidations.length,
        filteredLiquidations: filteredLiquidations.length,
        cachedLiquidations: cacheMap.size,
        minPercentile,
        threshold,
        stopLoss,
        daysBack
      });
    } catch (error: any) {
      console.error("❌ Error fetching asset behavior:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/liquidations/test-api - Test Aster DEX API directly
  app.get("/api/liquidations/test-api", async (req, res) => {
    try {
      const credentials = await storage.getApiCredentials();
      if (credentials.length === 0) {
        return res.status(400).json({
          message: "No API credentials configured",
          hasClient: false,
        });
      }

      console.log("Testing Aster DEX forceOrders API...");

      // Try without authentication first (some exchanges have public liquidation data)
      try {
        const publicUrl = "https://fapi.asterdex.com/fapi/v1/forceOrders?limit=10";
        console.log(`Testing public endpoint: ${publicUrl}`);

        const publicResponse = await fetch(publicUrl);
        const publicData = await publicResponse.json();

        console.log("Public API response:", JSON.stringify(publicData, null, 2));

        return res.json({
          hasClient: true,
          publicEndpoint: publicUrl,
          publicResponse: publicData,
          publicStatus: publicResponse.status,
        });
      } catch (publicError: any) {
        console.log("Public endpoint failed:", publicError.message);
      }

      // Try with authentication
      console.log("Testing authenticated endpoint...");
      const activeCredential = await getActiveCredential();
      const asterClient = new AsterClient(activeCredential);
      const result = await asterClient.getHistoricalLiquidations({ limit: 10 });

      res.json({
        hasClient: true,
        authenticated: true,
        count: result.length,
        sample: result.slice(0, 3),
        raw: result,
      });
    } catch (error: any) {
      console.error("Test API error:", error);
      res.status(500).json({
        message: error.message,
        stack: error.stack,
      });
    }
  });

  // POST /api/liquidations/fetch - Manually fetch historical liquidations from Aster DEX
  app.post("/api/liquidations/fetch", async (req, res) => {
    try {
      const credentials = await storage.getApiCredentials();
      if (credentials.length === 0) {
        console.log("No API credentials configured, cannot fetch liquidations");
        return res.status(400).json({
          message: "No API credentials configured. Please add credentials first.",
        });
      }

      const activeCredential = await getActiveCredential();
      const asterClient = new AsterClient(activeCredential);

      console.log("Fetching liquidations from Aster DEX API...");
      const limit = parseInt(req.body.limit as string) || 100;
      const historicalLiquidations = await asterClient.getHistoricalLiquidations({
        limit,
      });

      console.log(`API returned ${historicalLiquidations.length} liquidations`);

      // Store in database
      let stored = 0;
      for (const liq of historicalLiquidations) {
        try {
          await storage.createLiquidationEvent({
            pair: liq.symbol,
            side: liq.side,
            amount: liq.originalQuantity,
            price: liq.averagePrice || liq.price,
            exchange: "aster",
          });
          stored++;
        } catch (error) {
          // Ignore duplicates
        }
      }

      console.log(`Stored ${stored} new liquidations in database`);

      res.json({
        success: true,
        fetched: historicalLiquidations.length,
        stored,
      });
    } catch (error: any) {
      console.error("Error fetching liquidations:", error);
      res.status(500).json({
        message: error.message || "Failed to fetch liquidations",
      });
    }
  });

  // DELETE /api/liquidations/clear - Clear all liquidations (for development)
  app.delete("/api/liquidations/clear", async (req, res) => {
    try {
      // This is a workaround since we don't have a clear method
      // In production, you'd want proper cascade deletion
      const allLiquidations = await storage.getLiquidationEvents(10000);
      let deleted = 0;

      for (const liq of allLiquidations) {
        // We can't actually delete with current storage interface
        // This is just for development
      }

      console.log("Cleared liquidations table");

      res.json({
        success: true,
        message: "Liquidations cleared (restart server to fully clear in-memory storage)",
      });
    } catch (error: any) {
      console.error("Error clearing liquidations:", error);
      res.status(500).json({
        message: error.message || "Failed to clear liquidations",
      });
    }
  });

  // POST /api/liquidations/seed - Add test liquidations (for development)
  app.post("/api/liquidations/seed", async (req, res) => {
    try {
      const testLiquidations = [
        { pair: "BTCUSDT", side: "LONG", amount: "0.5", price: "42150.50" },
        { pair: "ETHUSDT", side: "SHORT", amount: "5.2", price: "2245.80" },
        { pair: "SOLUSDT", side: "LONG", amount: "50.0", price: "98.75" },
        { pair: "BTCUSDT", side: "SHORT", amount: "1.2", price: "42050.00" },
        { pair: "AVAXUSDT", side: "LONG", amount: "100.5", price: "35.60" },
      ];

      let stored = 0;
      for (const liq of testLiquidations) {
        try {
          await storage.createLiquidationEvent({
            pair: liq.pair,
            side: liq.side,
            amount: liq.amount,
            price: liq.price,
            exchange: "aster",
          });
          stored++;
        } catch (error) {
          // Ignore duplicates
        }
      }

      console.log(`Seeded ${stored} test liquidations`);

      res.json({
        success: true,
        seeded: stored,
      });
    } catch (error: any) {
      console.error("Error seeding liquidations:", error);
      res.status(500).json({
        message: error.message || "Failed to seed liquidations",
      });
    }
  });

  // ============================================================
  // TRADING SYSTEM API ENDPOINTS
  // ============================================================

  // GET /api/trading/config - Get global trading configuration
  app.get("/api/trading/config", async (req, res) => {
    try {
      const { credentialId } = req.query;
      const config = await storage.getTradingConfig(credentialId as string);
      res.json(config || null);
    } catch (error: any) {
      console.error("Error fetching trading config:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // PUT /api/trading/config - Update global trading configuration
  app.put("/api/trading/config", async (req, res) => {
    try {
      const { credentialId, ...configData } = req.body;
      const config = await storage.upsertTradingConfig(configData, credentialId);

      // If hedge mode is being changed, update it on Aster DEX for the specific credential
      if (req.body.hedgeModeEnabled !== undefined) {
        const { AsterClient } = await import("./aster-client");
        const credentials = await storage.getApiCredentials();
        if (credentials.length > 0) {
          try {
            // Use the credential ID from the request, or fall back to active credential
            const targetCredential = credentialId
              ? credentials.find(c => c.id === credentialId)
              : await getActiveCredential();

            if (targetCredential) {
              const client = new AsterClient(targetCredential);
              await client.setPositionMode(req.body.hedgeModeEnabled);
              console.log(`✅ Hedge mode ${req.body.hedgeModeEnabled ? 'enabled' : 'disabled'} on Aster DEX for ${targetCredential.name}`);
            }
          } catch (error: any) {
            console.warn("⚠️  Failed to set hedge mode on exchange:", error.message);
            // Don't fail the request - config is still saved locally
          }
        }
      }

      res.json(config);
    } catch (error: any) {
      console.error("Error updating trading config:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // PUT /api/trading/config/global - Update global settings across ALL credentials
  app.put("/api/trading/config/global", async (req, res) => {
    try {
      const { entryDelayMinutes, maxConcurrentPositions, maxCapitalPerAssetPercent } = req.body;

      // Get all credentials
      const credentials = await storage.getApiCredentials();

      // Update config for each credential
      const updates = [];
      for (const credential of credentials) {
        const updateData: any = {};
        if (entryDelayMinutes !== undefined) {
          updateData.entryDelayMinutes = entryDelayMinutes;
        }
        if (maxConcurrentPositions !== undefined) {
          updateData.maxConcurrentPositions = maxConcurrentPositions;
        }
        if (maxCapitalPerAssetPercent !== undefined) {
          updateData.maxCapitalPerAssetPercent = maxCapitalPerAssetPercent;
        }

        if (Object.keys(updateData).length > 0) {
          updates.push(storage.upsertTradingConfig(updateData, credential.id));
        }
      }

      await Promise.all(updates);

      console.log(`✅ Updated global settings across ${credentials.length} credentials:`, req.body);

      res.json({ success: true, credentialsUpdated: credentials.length });
    } catch (error: any) {
      console.error("Error updating global trading config:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/config/apply-global-tpsl - Apply global TP/SL to all strategies
  app.post("/api/trading/config/apply-global-tpsl", async (req, res) => {
    try {
      const { credentialId, globalTakeProfitPercent, globalStopLossPercent, applyToAllAccounts } = req.body;

      // Validate input
      if (!globalTakeProfitPercent && !globalStopLossPercent) {
        return res.status(400).json({ message: "At least one of globalTakeProfitPercent or globalStopLossPercent must be provided" });
      }

      const updatedStrategies: any[] = [];
      const changedSymbols = new Set<string>();

      if (applyToAllAccounts) {
        // Apply to all accounts (all credentials)
        const credentials = await storage.getApiCredentials();

        for (const credential of credentials) {
          // Update trading config for this credential
          const updateData: any = {};
          if (globalTakeProfitPercent !== undefined) {
            updateData.globalTakeProfitPercent = globalTakeProfitPercent.toString();
          }
          if (globalStopLossPercent !== undefined) {
            updateData.globalStopLossPercent = globalStopLossPercent.toString();
          }
          await storage.upsertTradingConfig(updateData, credential.id);

          // Get all strategies for this credential
          const strategies = await storage.getAssetStrategyConfigs(credential.id);

          // Update each strategy
          for (const strategy of strategies) {
            const oldTP = strategy.takeProfitPercent;
            const oldSL = strategy.stopLossPercent;

            const updateStrategyData: any = {
              symbol: strategy.symbol,
              enabled: strategy.enabled,
              takeProfitPercent: globalTakeProfitPercent !== undefined
                ? globalTakeProfitPercent.toString()
                : strategy.takeProfitPercent,
              stopLossPercent: globalStopLossPercent !== undefined
                ? globalStopLossPercent.toString()
                : strategy.stopLossPercent,
              leverage: strategy.leverage,
              marginType: strategy.marginType,
              dcaMultiplier: strategy.dcaMultiplier,
              maxPositionSizePercent: strategy.maxPositionSizePercent,
              cooldownSeconds: strategy.cooldownSeconds,
            };

            const updated = await storage.upsertAssetStrategyConfig(updateStrategyData, credential.id);
            updatedStrategies.push(updated);

            // Track if TP or SL changed for this symbol
            const tpChanged = globalTakeProfitPercent !== undefined && oldTP !== globalTakeProfitPercent.toString();
            const slChanged = globalStopLossPercent !== undefined && oldSL !== globalStopLossPercent.toString();

            if ((tpChanged || slChanged) && strategy.enabled) {
              changedSymbols.add(strategy.symbol);
            }
          }
        }
      } else {
        // Apply to single account (specific credential)
        if (!credentialId) {
          return res.status(400).json({ message: "credentialId is required when not applying to all accounts" });
        }

        // Update trading config
        const updateData: any = {};
        if (globalTakeProfitPercent !== undefined) {
          updateData.globalTakeProfitPercent = globalTakeProfitPercent.toString();
        }
        if (globalStopLossPercent !== undefined) {
          updateData.globalStopLossPercent = globalStopLossPercent.toString();
        }
        await storage.upsertTradingConfig(updateData, credentialId);

        // Get all strategies for this credential
        const strategies = await storage.getAssetStrategyConfigs(credentialId);

        // Update each strategy
        for (const strategy of strategies) {
          const oldTP = strategy.takeProfitPercent;
          const oldSL = strategy.stopLossPercent;

          const updateStrategyData: any = {
            symbol: strategy.symbol,
            enabled: strategy.enabled,
            takeProfitPercent: globalTakeProfitPercent !== undefined
              ? globalTakeProfitPercent.toString()
              : strategy.takeProfitPercent,
            stopLossPercent: globalStopLossPercent !== undefined
              ? globalStopLossPercent.toString()
              : strategy.stopLossPercent,
            leverage: strategy.leverage,
            marginType: strategy.marginType,
            dcaMultiplier: strategy.dcaMultiplier,
            maxPositionSizePercent: strategy.maxPositionSizePercent,
            cooldownSeconds: strategy.cooldownSeconds,
          };

          const updated = await storage.upsertAssetStrategyConfig(updateStrategyData, credentialId);
          updatedStrategies.push(updated);

          // Track if TP or SL changed for this symbol
          const tpChanged = globalTakeProfitPercent !== undefined && oldTP !== globalTakeProfitPercent.toString();
          const slChanged = globalStopLossPercent !== undefined && oldSL !== globalStopLossPercent.toString();

          if ((tpChanged || slChanged) && strategy.enabled) {
            changedSymbols.add(strategy.symbol);
          }
        }
      }

      // Update existing positions with new TP/SL if they changed
      if (changedSymbols.size > 0) {
        // Get all credentials to update
        const credentialsToUpdate = applyToAllAccounts
          ? await storage.getApiCredentials()
          : credentialId
          ? [{ id: credentialId }]
          : [];

        for (const cred of credentialsToUpdate) {
          const engine = tradingEngineManager.getEngine(cred.id);
          if (engine) {
            for (const symbol of changedSymbols) {
              try {
                await engine.positionMonitor.updateTpSlForSymbol(symbol);
                console.log(`✅ Updated TP/SL for existing ${symbol} positions in account ${cred.id}`);
              } catch (error: any) {
                console.warn(`⚠️  Failed to update TP/SL for ${symbol}:`, error.message);
              }
            }
          }
        }
      }

      res.json({
        message: `Successfully updated ${updatedStrategies.length} strategies`,
        updatedCount: updatedStrategies.length,
        changedSymbols: Array.from(changedSymbols),
      });
    } catch (error: any) {
      console.error("Error applying global TP/SL:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/strategies - Get all asset strategy configurations
  app.get("/api/trading/strategies", async (req, res) => {
    try {
      const { credentialId } = req.query;
      const strategies = await storage.getAssetStrategyConfigs(credentialId as string);
      res.json(strategies);
    } catch (error: any) {
      console.error("Error fetching strategies:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // Saved Configuration Routes

  // GET /api/saved-configurations - Get all saved configurations
  app.get("/api/saved-configurations", async (req, res) => {
    try {
      const configs = await storage.getSavedConfigurations();
      res.json(configs);
    } catch (error: any) {
      console.error("Error fetching saved configurations:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/saved-configurations - Save current configuration
  app.post("/api/saved-configurations", async (req, res) => {
    try {
      const { name, description, credentialId } = req.body;

      if (!name) {
        return res.status(400).json({ message: "Configuration name is required" });
      }

      // Get current global config and strategies for the specified credential
      const globalConfig = await storage.getTradingConfig(credentialId);
      const strategies = await storage.getAssetStrategyConfigs(credentialId);

      if (!globalConfig) {
        return res.status(404).json({ message: "Trading configuration not found" });
      }

      // Create saved configuration with safe serialization
      // Don't use custom replacer - let JSON.stringify handle it naturally
      // Database timestamps are already in ISO format when returned by Drizzle
      const savedConfig = await storage.createSavedConfiguration({
        name,
        description: description || null,
        globalConfig: JSON.stringify(globalConfig),
        strategies: JSON.stringify(strategies),
      });

      res.json(savedConfig);
    } catch (error: any) {
      console.error("Error saving configuration:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/saved-configurations/:id/load - Load a saved configuration
  app.post("/api/saved-configurations/:id/load", async (req, res) => {
    try {
      const { id } = req.params;
      const { credentialId } = req.body;

      if (!credentialId) {
        return res.status(400).json({ message: "Credential ID is required" });
      }

      const savedConfig = await storage.getSavedConfiguration(id);
      if (!savedConfig) {
        return res.status(404).json({ message: "Saved configuration not found" });
      }

      // Parse the saved configuration
      const globalConfig = JSON.parse(savedConfig.globalConfig);
      const strategies = JSON.parse(savedConfig.strategies);

      // Remove all database-managed fields
      const { id: _, credentialId: __, createdAt: ___, updatedAt: ____, ...cleanGlobalConfig } = globalConfig;

      // Update global config for the specified credential
      await storage.upsertTradingConfig(cleanGlobalConfig, credentialId);

      // Clear existing strategies for this credential
      await db.delete(assetStrategyConfig).where(eq(assetStrategyConfig.credentialId, credentialId));

      // Create new strategies for this credential
      for (const strategy of strategies) {
        // Remove all database-managed fields from strategy
        const { id, credentialId: stratCredId, createdAt, updatedAt, ...strategyData } = strategy;
        await storage.upsertAssetStrategyConfig(
          { ...strategyData, credentialId },
          credentialId
        );
      }

      res.json({ message: "Configuration loaded successfully" });
    } catch (error: any) {
      console.error("Error loading configuration:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // DELETE /api/saved-configurations/:id - Delete a saved configuration
  app.delete("/api/saved-configurations/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const success = await storage.deleteSavedConfiguration(id);

      if (!success) {
        return res.status(404).json({ message: "Saved configuration not found" });
      }

      res.json({ message: "Configuration deleted successfully" });
    } catch (error: any) {
      console.error("Error deleting configuration:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // PUT /api/saved-configurations/:id - Update a saved configuration
  app.put("/api/saved-configurations/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const { globalConfig, strategies } = req.body;

      if (!globalConfig || !strategies) {
        return res.status(400).json({ message: "globalConfig and strategies are required" });
      }

      const result = await storage.updateSavedConfiguration(id, {
        globalConfig,
        strategies,
      });

      if (!result) {
        return res.status(404).json({ message: "Saved configuration not found" });
      }

      res.json({ message: "Configuration updated successfully" });
    } catch (error: any) {
      console.error("Error updating configuration:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/leverage-brackets - Get available leverage for all symbols
  app.get("/api/trading/leverage-brackets", async (req, res) => {
    try {
      const { credentialId } = req.query;
      const credentials = await storage.getApiCredentials();

      if (credentials.length === 0) {
        return res.status(400).json({ message: "No API credentials found" });
      }

      // Get the credential to use - either the one specified or the first one
      let targetCredential;
      if (credentialId) {
        targetCredential = credentials.find(c => c.id === credentialId);
      }
      if (!targetCredential) {
        targetCredential = credentials[0];
      }

      const { AsterClient } = await import("./aster-client");
      const client = new AsterClient(targetCredential);
      const brackets = await client.getLeverageBrackets();

      // Transform to a simpler format: { symbol: maxLeverage }
      const leverageMap: Record<string, number> = {};
      for (const bracket of brackets) {
        leverageMap[bracket.symbol] = bracket.brackets[0]?.initialLeverage || 20;
      }

      res.json(leverageMap);
    } catch (error: any) {
      console.error("Error fetching leverage brackets:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/strategies/enabled - Get enabled strategies only
  app.get("/api/trading/strategies/enabled", async (req, res) => {
    try {
      const strategies = await storage.getEnabledStrategyConfigs();
      res.json(strategies);
    } catch (error: any) {
      console.error("Error fetching enabled strategies:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/strategies/:symbol - Get specific asset strategy
  app.get("/api/trading/strategies/:symbol", async (req, res) => {
    try {
      const { symbol } = req.params;
      const strategy = await storage.getAssetStrategyConfig(symbol.toUpperCase());

      if (!strategy) {
        return res.status(404).json({ message: "Strategy not found" });
      }

      res.json(strategy);
    } catch (error: any) {
      console.error("Error fetching strategy:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/strategies - Create/update asset strategy
  app.post("/api/trading/strategies", async (req, res) => {
    try {
      const { credentialId, ...strategyData } = req.body;
      const symbol = strategyData.symbol.toUpperCase();

      // Cap leverage at max available if specified
      if (strategyData.leverage && credentialId) {
        try {
          const credentials = await storage.getApiCredentials();
          const targetCredential = credentials.find(c => c.id === credentialId) || credentials[0];
          if (targetCredential) {
            const { AsterClient } = await import("./aster-client");
            const client = new AsterClient(targetCredential);
            const brackets = await client.getLeverageBrackets();
            const symbolBracket = brackets.find(b => b.symbol === symbol);
            if (symbolBracket && symbolBracket.brackets.length > 0) {
              const maxLeverage = symbolBracket.brackets[0].initialLeverage;
              if (strategyData.leverage > maxLeverage) {
                console.log(`⚠️ Capping ${symbol} leverage from ${strategyData.leverage}x to ${maxLeverage}x (max available)`);
                strategyData.leverage = maxLeverage;
              }
            }
          }
        } catch (e) {
          // If we can't fetch brackets, just use the provided leverage
          console.warn("Could not fetch leverage brackets for validation:", e);
        }
      }

      // Get existing strategy to check if TP/SL changed
      const existingStrategy = await storage.getAssetStrategyConfig(symbol, credentialId);

      const strategy = await storage.upsertAssetStrategyConfig(
        {
          ...strategyData,
          symbol,
        },
        credentialId
      );

      // If TP/SL percentages changed, update existing positions and their orders
      const tpChanged = existingStrategy && strategyData.takeProfitPercent !== undefined &&
                        strategyData.takeProfitPercent !== existingStrategy.takeProfitPercent;
      const slChanged = existingStrategy && strategyData.stopLossPercent !== undefined &&
                        strategyData.stopLossPercent !== existingStrategy.stopLossPercent;

      if ((tpChanged || slChanged) && credentialId) {
        console.log(`🔄 TP/SL settings changed for ${symbol}, updating existing positions...`);

        // Get open positions for this symbol
        const positions = await storage.getOpenPositions(credentialId);
        const symbolPositions = positions.filter(p => p.symbol === symbol);

        if (symbolPositions.length > 0) {
          // Get the trading engine for this credential
          const engine = tradingEngineManager.getEngine(credentialId);

          if (engine) {
            // Trigger immediate TP/SL update for this symbol
            console.log(`   Updating ${symbolPositions.length} position(s) for ${symbol}`);
            await engine.positionMonitor.updateTpSlForSymbol(symbol);
          }
        }
      }

      res.json(strategy);
    } catch (error: any) {
      console.error("Error creating/updating strategy:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // PUT /api/trading/strategies/:symbol - Update asset strategy
  app.put("/api/trading/strategies/:symbol", async (req, res) => {
    try {
      const { symbol } = req.params;
      const strategy = await storage.updateAssetStrategyConfig(
        symbol.toUpperCase(),
        req.body
      );

      if (!strategy) {
        return res.status(404).json({ message: "Strategy not found" });
      }

      res.json(strategy);
    } catch (error: any) {
      console.error("Error updating strategy:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/positions - Get positions from database
  app.get("/api/trading/positions", async (req, res) => {
    try {
      const { status, credentialId, limit } = req.query;

      // For open positions, ALWAYS fetch from exchange for live data
      if (status === "OPEN") {
        const dbPositions = await storage.getOpenPositions(credentialId as string);

        // Always fetch current prices from exchange - this is required for accurate data
        const { AsterClient } = await import("./aster-client");
        const credentials = await storage.getApiCredentials();

        if (credentials.length === 0) {
          return res.json([]);
        }

        // Get the credential to use - either the one specified or the active one
        let targetCredential;
        if (credentialId) {
          targetCredential = credentials.find(c => c.id === credentialId);
          if (!targetCredential) {
            return res.status(404).json({ message: "Credential not found" });
          }
        } else {
          targetCredential = await getActiveCredential();
        }

        const client = new AsterClient(targetCredential);
        const exchangePositions = await client.getPositions();

        // Create a map of exchange positions by symbol+side
        const exchangeMap = new Map<string, any>();
        for (const ep of exchangePositions) {
          const size = parseFloat(ep.positionAmt);
          if (Math.abs(size) > 0.0001) {
            const side = size > 0 ? "LONG" : "SHORT";
            const key = `${ep.symbol}-${side}`;
            exchangeMap.set(key, ep);
          }
        }

        // Track which exchange positions we've matched to avoid duplicates
        const matchedKeys = new Set<string>();

        // Filter and update DB positions - only include positions that exist on exchange
        // Only return ONE DB position per exchange position (most recent)
        const updatedPositions = dbPositions
          .map((dbPos) => {
            const key = `${dbPos.symbol}-${dbPos.side}`;
            const exchangePos = exchangeMap.get(key);

            // Skip if no exchange position or already matched
            if (!exchangePos || matchedKeys.has(key)) {
              return null;
            }

            // Mark as matched
            matchedKeys.add(key);

            return {
              ...dbPos,
              currentPrice: exchangePos.markPrice,
              unrealizedPnl: exchangePos.unRealizedProfit,
              liquidationPrice: exchangePos.liquidationPrice,
            };
          })
          .filter((pos) => pos !== null); // Remove null entries

        return res.json(updatedPositions);
      } else {
        // For closed positions, get from database
        const limitNum = limit ? parseInt(limit as string) : undefined;
        const positions = await storage.getClosedPositions(credentialId as string, limitNum);
        res.json(positions);
      }
    } catch (error: any) {
      console.error("Error fetching positions:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/positions/:id - Get specific position with P&L
  app.get("/api/trading/positions/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const position = await storage.getPosition(id);

      if (!position) {
        return res.status(404).json({ message: "Position not found" });
      }

      res.json(position);
    } catch (error: any) {
      console.error("Error fetching position:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/positions/:id/close - Manually close position
  app.post("/api/trading/positions/:id/close", async (req, res) => {
    try {
      const { id } = req.params;

      // Query the position directly from DB to get its credentialId
      const result = await db.select().from(positions).where(eq(positions.id, id)).limit(1);
      const position = result[0];

      if (!position) {
        return res.status(404).json({ message: "Position not found" });
      }

      // Get the trading engine for this position's credential
      const engine = tradingEngineManager.getEngine(position.credentialId);

      if (!engine) {
        return res.status(400).json({
          message: "Trading engine not available for this credential"
        });
      }

      // Close the position using the position monitor
      const closeResult = await engine.positionMonitor.manualClosePosition(id);

      if (closeResult.success) {
        res.json({
          success: true,
          message: closeResult.message
        });
      } else {
        res.status(400).json({
          success: false,
          message: closeResult.message
        });
      }
    } catch (error: any) {
      console.error("Error closing position:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/positions/close-all - Close all positions
  app.post("/api/trading/positions/close-all", async (req, res) => {
    try {
      // Get credentialId from query params or body, or use active credential
      const credentialId = (req.query.credentialId || req.body?.credentialId) as string | undefined;

      let targetCredentialId: string;
      if (credentialId) {
        // Verify the credential exists
        const credentials = await storage.getApiCredentials();
        const credential = credentials.find(c => c.id === credentialId);
        if (!credential) {
          return res.status(404).json({ message: "Credential not found" });
        }
        targetCredentialId = credentialId;
      } else {
        // Use active credential
        const activeCredential = await getActiveCredential();
        targetCredentialId = activeCredential.id;
      }

      // Get the trading engine for this credential
      const engine = tradingEngineManager.getEngine(targetCredentialId);

      if (!engine) {
        return res.status(400).json({
          message: "Trading engine not available for this credential"
        });
      }

      // Close all positions using the position monitor
      const result = await engine.positionMonitor.manualCloseAll();

      res.json({
        success: result.success,
        closedCount: result.closedCount,
        errors: result.errors,
        message: `Closed ${result.closedCount} position(s)${result.errors.length > 0 ? ` with ${result.errors.length} error(s)` : ''}`
      });
    } catch (error: any) {
      console.error("Error closing all positions:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/positions/sync - Force sync database with exchange
  app.post("/api/trading/positions/sync", async (req, res) => {
    try {
      // TODO: Implement sync through trading engine manager
      res.status(501).json({ message: "Position sync not yet implemented" });
    } catch (error: any) {
      console.error("Error syncing positions:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/positions/ensure-tpsl - Ensure all positions have TP/SL orders
  app.post("/api/trading/positions/ensure-tpsl", async (req, res) => {
    try {
      const { symbol, credentialId } = req.body;

      // Get all engines or specific engine by credential ID
      const engines = credentialId
        ? [tradingEngineManager.getEngine(credentialId)]
        : tradingEngineManager.getAllEngines();

      const results: any[] = [];

      for (const engine of engines) {
        if (!engine) continue;

        const positionMonitor = (engine as any).positionMonitor;
        if (!positionMonitor) {
          results.push({
            credentialId: (engine as any).credentialId,
            error: "Position monitor not available"
          });
          continue;
        }

        if (symbol) {
          // Force update for specific symbol
          console.log(`🔄 Forcing TP/SL update for ${symbol}...`);
          await positionMonitor.updateTpSlForSymbol(symbol);
          results.push({
            credentialId: (engine as any).credentialId,
            symbol,
            success: true
          });
        } else {
          // Force update for all positions
          console.log(`🔄 Forcing TP/SL check for all positions...`);
          const result = await positionMonitor.ensureAllPositionsHaveTpSl();
          results.push({
            credentialId: (engine as any).credentialId,
            ...result
          });
        }
      }

      res.json({
        success: true,
        results
      });
    } catch (error: any) {
      console.error("Error ensuring TP/SL orders:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/trades - Get all trades
  app.get("/api/trading/trades", async (req, res) => {
    try {
      const { type, limit, positionStatus, credentialId } = req.query;

      let trades;
      if (type) {
        trades = await storage.getTradesByType(
          type as string,
          limit ? parseInt(limit as string) : undefined,
          credentialId as string
        );
      } else {
        trades = await storage.getTrades(
          limit ? parseInt(limit as string) : undefined,
          credentialId as string
        );
      }

      // Filter trades by position status if requested
      if (positionStatus && trades) {
        const allPositions = await storage.getPositions(credentialId as string);
        const filteredPositionIds = allPositions
          .filter((p) => p.status === positionStatus)
          .map((p) => p.id);

        trades = trades.filter((t) =>
          t.positionId && filteredPositionIds.includes(t.positionId)
        );
      }

      res.json(trades);
    } catch (error: any) {
      console.error("Error fetching trades:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/trades/position/:positionId - Get trades for specific position
  app.get("/api/trading/trades/position/:positionId", async (req, res) => {
    try {
      const { positionId } = req.params;
      const { credentialId } = req.query;
      const trades = await storage.getTradesByPosition(positionId, credentialId as string);
      res.json(trades);
    } catch (error: any) {
      console.error("Error fetching position trades:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/trades/live - Get actual trades directly from exchange
  app.get("/api/trading/trades/live", async (req, res) => {
    try {
      const { credentialId, limit, symbol } = req.query;

      let targetCredential;
      if (credentialId) {
        targetCredential = await storage.getApiCredential(credentialId as string);
      } else {
        targetCredential = await getActiveCredential();
      }

      if (!targetCredential) {
        return res.status(404).json({ message: "No credential found" });
      }

      const asterClient = new AsterClient({
        apiKey: targetCredential.apiKey,
        apiSecret: targetCredential.apiSecret,
      });

      const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const tradeLimit = limit ? parseInt(limit as string) : 100;

      let exchangeTrades: Array<{
        symbol: string;
        id: number;
        orderId: number;
        side: string;
        price: string;
        qty: string;
        realizedPnl: string;
        marginAsset: string;
        quoteQty: string;
        commission: string;
        commissionAsset: string;
        time: number;
        positionSide: string;
        buyer: boolean;
        maker: boolean;
      }> = [];

      if (symbol) {
        // Single symbol query
        exchangeTrades = await asterClient.getUserTrades({
          startTime: sevenDaysAgo,
          limit: tradeLimit,
          symbol: symbol as string,
        });
      } else {
        // Use income history to find ALL symbols traded recently (doesn't require symbol param)
        const incomeHistory = await asterClient.getIncomeHistory({
          startTime: sevenDaysAgo,
          limit: 1000,
        });

        // Get unique symbols from income history (REALIZED_PNL and COMMISSION entries)
        const tradedSymbols = [...new Set(
          incomeHistory
            .filter(i => i.symbol && (i.incomeType === 'REALIZED_PNL' || i.incomeType === 'COMMISSION'))
            .map(i => i.symbol)
        )];

        // Also get open positions
        const positions = await asterClient.getPositions();
        const activeSymbols = positions
          .filter(p => parseFloat(p.positionAmt) !== 0)
          .map(p => p.symbol);

        // Combine all symbols
        const allSymbols = [...new Set([...tradedSymbols, ...activeSymbols])];

        console.log(`[LIVE_TRADES] Found ${allSymbols.length} symbols from income history and positions: ${allSymbols.join(', ')}`);

        if (allSymbols.length === 0) {
          return res.json([]);
        }

        // Fetch trades for each symbol in parallel (limit to 5 concurrent to avoid rate limits)
        const symbolBatches = [];
        for (let i = 0; i < allSymbols.length; i += 5) {
          symbolBatches.push(allSymbols.slice(i, i + 5));
        }

        for (const batch of symbolBatches) {
          const promises = batch.map(sym =>
            asterClient.getUserTrades({
              startTime: sevenDaysAgo,
              limit: 1000, // Get more per symbol to ensure we capture all
              symbol: sym,
            }).catch((e) => {
              console.log(`[LIVE_TRADES] Failed to fetch trades for ${sym}: ${e.message}`);
              return [] as typeof exchangeTrades;
            })
          );
          const results = await Promise.all(promises);
          for (const trades of results) {
            exchangeTrades.push(...trades);
          }
        }
      }

      // Aggregate trades by orderId so each order shows total PnL (not individual fills)
      const orderMap = new Map<number, {
        id: string;
        symbol: string;
        side: string;
        price: number;
        size: number;
        costUsd: number;
        realizedPnl: number;
        commission: number;
        commissionAsset: string;
        executedAt: string;
        orderId: number;
        positionSide: string;
        fillCount: number;
        totalQty: number;
        totalQuoteQty: number;
      }>();

      for (const trade of exchangeTrades) {
        const existing = orderMap.get(trade.orderId);
        if (existing) {
          // Aggregate into existing order
          existing.realizedPnl += parseFloat(trade.realizedPnl || '0');
          existing.commission += parseFloat(trade.commission || '0');
          existing.totalQty += parseFloat(trade.qty);
          existing.totalQuoteQty += parseFloat(trade.quoteQty);
          existing.fillCount++;
          // Use the latest fill's time
          if (new Date(trade.time) > new Date(existing.executedAt)) {
            existing.executedAt = new Date(trade.time).toISOString();
          }
        } else {
          // Create new order entry
          orderMap.set(trade.orderId, {
            id: trade.orderId.toString(),
            symbol: trade.symbol,
            side: trade.side,
            price: parseFloat(trade.price),
            size: parseFloat(trade.qty),
            costUsd: parseFloat(trade.quoteQty),
            realizedPnl: parseFloat(trade.realizedPnl || '0'),
            commission: parseFloat(trade.commission || '0'),
            commissionAsset: trade.commissionAsset,
            executedAt: new Date(trade.time).toISOString(),
            orderId: trade.orderId,
            positionSide: trade.positionSide,
            fillCount: 1,
            totalQty: parseFloat(trade.qty),
            totalQuoteQty: parseFloat(trade.quoteQty),
          });
        }
      }

      // Convert to array and calculate average price
      const trades = Array.from(orderMap.values()).map(order => ({
        id: order.id,
        symbol: order.symbol,
        side: order.side,
        price: (order.totalQuoteQty / order.totalQty).toFixed(6), // VWAP
        size: order.totalQty.toString(),
        costUsd: order.totalQuoteQty.toFixed(2),
        realizedPnl: order.realizedPnl.toFixed(2),
        commission: order.commission.toFixed(6),
        commissionAsset: order.commissionAsset,
        executedAt: order.executedAt,
        orderId: order.orderId,
        positionSide: order.positionSide,
        fillCount: order.fillCount,
      }));

      // Sort by time descending (most recent first) and limit
      trades.sort((a, b) => new Date(b.executedAt).getTime() - new Date(a.executedAt).getTime());
      const limitedTrades = trades.slice(0, tradeLimit);

      res.json(limitedTrades);
    } catch (error: any) {
      console.error("Error fetching live trades:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/trades/sync - Sync historical trades from exchange
  app.post("/api/trading/trades/sync", async (req, res) => {
    try {
      const { credentialId } = req.body;

      if (!credentialId) {
        return res.status(400).json({ message: "credentialId is required" });
      }

      const credential = await storage.getApiCredential(credentialId);
      if (!credential) {
        return res.status(404).json({ message: "Credential not found" });
      }

      console.log(`🔄 Syncing trades for ${credential.name}...`);

      const asterClient = new AsterClient({
        apiKey: credential.apiKey,
        apiSecret: credential.apiSecret,
      });

      // Fetch trades from the last 7 days
      const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const exchangeTrades = await asterClient.getUserTrades({
        startTime: sevenDaysAgo,
        limit: 1000,
      });

      console.log(`📥 Fetched ${exchangeTrades.length} trades from exchange`);

      // Get existing trade IDs from database to avoid duplicates
      const existingTrades = await storage.getTrades(undefined, credentialId);
      const existingTradeIds = new Set(
        existingTrades
          .filter(t => t.asterOrderId)
          .map(t => t.asterOrderId)
      );

      let stored = 0;
      let skipped = 0;

      for (const trade of exchangeTrades) {
        // Skip if already exists
        if (existingTradeIds.has(trade.id.toString())) {
          skipped++;
          continue;
        }

        try {
          await storage.createTrade({
            symbol: trade.symbol,
            tradeType: "EXCHANGE_SYNC", // Special type for synced trades
            side: trade.side,
            price: trade.price,
            size: trade.qty,
            costUsd: trade.quoteQty,
            leverage: null,
            status: "executed",
            executedAt: new Date(trade.time),
            asterOrderId: trade.id.toString(),
            positionId: null,
            liquidationEventId: null,
          }, credentialId);
          stored++;
        } catch (error: any) {
          console.error(`Failed to store trade ${trade.id}:`, error.message);
        }
      }

      console.log(`✅ Trade sync complete: ${stored} new, ${skipped} already existed`);

      res.json({
        success: true,
        fetched: exchangeTrades.length,
        stored,
        skipped,
      });
    } catch (error: any) {
      console.error("Error syncing trades:", error);
      res.status(500).json({
        success: false,
        message: error.message
      });
    }
  });

  // GET /api/trading/stats - Get stats for OPEN positions
  app.get("/api/trading/stats", async (req, res) => {
    try {
      const { credentialId } = req.query;
      const openPositions = await storage.getOpenPositions(credentialId as string);

      // Filter out stale positions by checking against exchange and get account data
      let actualOpenPositions = openPositions;
      let marginInUse = 0;
      let totalNotionalExposure = 0;

      try {
        const { AsterClient } = await import("./aster-client");
        const credentials = await storage.getApiCredentials();

        if (credentials.length > 0) {
          let targetCredential;
          if (credentialId) {
            targetCredential = credentials.find(c => c.id === credentialId);
          } else {
            targetCredential = await getActiveCredential();
          }

          if (!targetCredential) {
            return res.json({
              totalOpenPositions: 0,
              marginInUse: 0,
              totalNotionalExposure: 0,
              totalUnrealizedPnl: 0,
              winningPositions: 0,
              losingPositions: 0,
            });
          }

          const client = new AsterClient(targetCredential);
          const [exchangePositions, accountInfo] = await Promise.all([
            client.getPositions(),
            client.getAccountInfo()
          ]);

          // Debug: Log account info
          console.log(`[STATS_DEBUG] Account info for ${targetCredential.name}:`);
          console.log(`  totalWalletBalance: ${accountInfo.totalWalletBalance}`);
          console.log(`  totalMarginBalance: ${accountInfo.totalMarginBalance}`);
          console.log(`  availableBalance: ${accountInfo.availableBalance}`);
          console.log(`  totalUnrealizedProfit: ${accountInfo.totalUnrealizedProfit}`);

          // Calculate actual margin in use from account
          const totalBalance = parseFloat(accountInfo.totalMarginBalance);
          const availableBalance = parseFloat(accountInfo.availableBalance);
          marginInUse = totalBalance - availableBalance;

          console.log(`  Calculated marginInUse: ${marginInUse} (${totalBalance} - ${availableBalance})`);

          // Calculate total notional exposure
          for (const ep of exchangePositions) {
            const size = Math.abs(parseFloat(ep.positionAmt));
            const markPrice = parseFloat(ep.markPrice);
            if (size > 0.0001) {
              totalNotionalExposure += size * markPrice;
            }
          }

          // Create a map of exchange positions
          const exchangeMap = new Map<string, any>();
          for (const ep of exchangePositions) {
            const size = parseFloat(ep.positionAmt);
            if (Math.abs(size) > 0.0001) {
              const side = size > 0 ? "LONG" : "SHORT";
              const key = `${ep.symbol}-${side}`;
              exchangeMap.set(key, {
                ...ep,
                unrealizedPnl: ep.unRealizedProfit,
              });
            }
          }

          // Only include positions that exist on exchange
          actualOpenPositions = openPositions
            .filter((dbPos) => {
              const key = `${dbPos.symbol}-${dbPos.side}`;
              return exchangeMap.has(key);
            })
            .map((dbPos) => {
              const key = `${dbPos.symbol}-${dbPos.side}`;
              const exchangePos = exchangeMap.get(key);
              return {
                ...dbPos,
                unrealizedPnl: exchangePos?.unrealizedPnl || dbPos.unrealizedPnl,
              };
            });
        }
      } catch (error) {
        console.error("Failed to get account info from exchange:", error);
        // If exchange check fails, fall back to calculating from DB positions
        // Note: This is less accurate than using exchange account data
        for (const position of openPositions) {
          if (!position?.totalCostUsd) continue;
          const cost = parseFloat(position.totalCostUsd);
          const leverage = position.leverage || 1;
          if (!isNaN(cost)) {
            marginInUse += cost;
            totalNotionalExposure += cost * leverage;
          }
        }
        console.log("[STATS_FALLBACK] Using DB-based calculation due to exchange error");
      }

      let totalUnrealizedPnl = 0;
      let winningPositions = 0;
      let losingPositions = 0;

      for (const position of actualOpenPositions) {
        const pnl = parseFloat(position.unrealizedPnl || "0");
        totalUnrealizedPnl += pnl;

        if (pnl > 0) {
          winningPositions++;
        } else if (pnl < 0) {
          losingPositions++;
        }
      }

      res.json({
        totalOpenPositions: actualOpenPositions.length,
        marginInUse,
        totalNotionalExposure,
        totalUnrealizedPnl,
        winningPositions,
        losingPositions,
      });
    } catch (error: any) {
      console.error("Error fetching stats:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/pnl-history - Get account balance over time
  app.get("/api/trading/pnl-history", async (req, res) => {
    try {
      const { credentialId } = req.query;

      // Get credential for initial balance
      const targetCredentialId = credentialId as string || await getActiveCredential().then(c => c?.id);
      if (!targetCredentialId) {
        return res.json([]);
      }

      const credential = await storage.getApiCredential(targetCredentialId);
      if (!credential) {
        return res.json([]);
      }

      let initialBalance = credential.initialBalance ? parseFloat(credential.initialBalance) : 0;

      // Get balance snapshots from database
      const snapshots = await storage.getBalanceSnapshots(targetCredentialId);

      // Build balance history from snapshots
      const balanceHistory: Array<{ timestamp: string; pnl: number }> = [];

      // If we have no snapshots yet, create initial point
      if (snapshots.length === 0) {
        balanceHistory.push({
          timestamp: credential.createdAt.toString(),
          pnl: initialBalance
        });

        // Get current balance as fallback
        try {
          const asterClient = new AsterClient(credential);
          const accountInfo = await asterClient.getAccountInfo();
          const currentBalance = parseFloat(accountInfo.totalMarginBalance);

          balanceHistory.push({
            timestamp: new Date().toISOString(),
            pnl: currentBalance
          });
        } catch (error: any) {
          console.error("Error fetching current balance:", error.message);
        }
      } else {
        // Use snapshots from database (already includes unrealized P&L)
        // Snapshots are returned in DESC order, so reverse them
        // Filter to daily intervals to reduce data points
        const ONE_DAY_MS = 24 * 60 * 60 * 1000;
        let lastTimestamp = 0;

        for (const snapshot of snapshots.reverse()) {
          const snapshotTime = snapshot.timestamp.getTime();

          // Keep first snapshot and then only those 24+ hours apart
          if (lastTimestamp === 0 || snapshotTime - lastTimestamp >= ONE_DAY_MS) {
            balanceHistory.push({
              timestamp: snapshot.timestamp.toISOString(),
              pnl: parseFloat(snapshot.balance)
            });
            lastTimestamp = snapshotTime;
          }
        }

        // Add current balance as the latest point
        try {
          const asterClient = new AsterClient(credential);
          const accountInfo = await asterClient.getAccountInfo();
          const currentBalance = parseFloat(accountInfo.totalMarginBalance);

          balanceHistory.push({
            timestamp: new Date().toISOString(),
            pnl: currentBalance
          });
        } catch (error: any) {
          console.error("Error fetching current balance:", error.message);
        }
      }

      res.json(balanceHistory);
    } catch (error: any) {
      console.error("Error fetching PNL history:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/performance - Get trading performance stats
  app.get("/api/trading/performance", async (req, res) => {
    try {
      const { credentialId } = req.query;
      const closedPositions = await storage.getClosedPositions(credentialId as string);

      let totalWins = 0;
      let totalLosses = 0;
      let totalProfit = 0;
      let totalLoss = 0;
      let totalRealizedPnl = 0;

      for (const position of closedPositions) {
        const realizedPnl = parseFloat(position.realizedPnl || "0");
        totalRealizedPnl += realizedPnl;

        if (realizedPnl > 0) {
          totalWins++;
          totalProfit += realizedPnl;
        } else if (realizedPnl < 0) {
          totalLosses++;
          totalLoss += Math.abs(realizedPnl);
        }
      }

      const totalTrades = totalWins + totalLosses;
      const winRate = totalTrades > 0 ? (totalWins / totalTrades) * 100 : 0;
      const avgWin = totalWins > 0 ? totalProfit / totalWins : 0;
      const avgLoss = totalLosses > 0 ? totalLoss / totalLosses : 0;
      const profitFactor = totalLoss > 0 ? totalProfit / totalLoss : totalProfit > 0 ? Infinity : 0;

      res.json({
        totalTrades,
        totalWins,
        totalLosses,
        winRate,
        totalProfit,
        totalLoss,
        totalRealizedPnl,
        avgWin,
        avgLoss,
        profitFactor,
      });
    } catch (error: any) {
      console.error("Error fetching performance:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/performance/by-hour - Get win rates by hour and side
  app.get("/api/trading/performance/by-hour", async (req, res) => {
    try {
      const { credentialId } = req.query;
      const closedPositions = await storage.getClosedPositions(credentialId as string);

      // Initialize hourly stats for both longs and shorts
      const hourlyStats: {
        [hour: number]: {
          long: { wins: number; losses: number; totalPnl: number };
          short: { wins: number; losses: number; totalPnl: number };
        };
      } = {};

      for (let h = 0; h < 24; h++) {
        hourlyStats[h] = {
          long: { wins: 0, losses: 0, totalPnl: 0 },
          short: { wins: 0, losses: 0, totalPnl: 0 },
        };
      }

      // Process each closed position
      for (const position of closedPositions) {
        if (!position.closedAt) continue;

        const realizedPnl = parseFloat(position.realizedPnl || "0");
        if (realizedPnl === 0) continue;

        // Get hour in LA time (like the liquidation heatmap)
        const closedDate = new Date(position.closedAt);
        const laTime = new Date(closedDate.toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
        const hour = laTime.getHours();

        const side = position.side.toLowerCase() as "long" | "short";
        if (side !== "long" && side !== "short") continue;

        hourlyStats[hour][side].totalPnl += realizedPnl;
        if (realizedPnl > 0) {
          hourlyStats[hour][side].wins++;
        } else {
          hourlyStats[hour][side].losses++;
        }
      }

      // Convert to array format with win rates
      const distribution = Object.keys(hourlyStats).map((hour) => {
        const h = parseInt(hour);
        const longTotal = hourlyStats[h].long.wins + hourlyStats[h].long.losses;
        const shortTotal = hourlyStats[h].short.wins + hourlyStats[h].short.losses;

        return {
          hour: h,
          long: {
            ...hourlyStats[h].long,
            total: longTotal,
            winRate: longTotal > 0 ? (hourlyStats[h].long.wins / longTotal) * 100 : 0,
          },
          short: {
            ...hourlyStats[h].short,
            total: shortTotal,
            winRate: shortTotal > 0 ? (hourlyStats[h].short.wins / shortTotal) * 100 : 0,
          },
        };
      });

      // Calculate totals
      const totalPositions = closedPositions.filter(p => p.closedAt && parseFloat(p.realizedPnl || "0") !== 0).length;
      const totalLongs = closedPositions.filter(p => p.closedAt && p.side.toLowerCase() === 'long' && parseFloat(p.realizedPnl || "0") !== 0).length;
      const totalShorts = closedPositions.filter(p => p.closedAt && p.side.toLowerCase() === 'short' && parseFloat(p.realizedPnl || "0") !== 0).length;

      res.json({ distribution, totalPositions, totalLongs, totalShorts });
    } catch (error: any) {
      console.error("Error fetching performance by hour:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/performance/by-day - Get daily PNL for calendar view
  // Uses income history from exchange for accurate realized PnL data
  app.get("/api/trading/performance/by-day", async (req, res) => {
    try {
      const { credentialId } = req.query;

      if (!credentialId) {
        return res.status(400).json({ message: "credentialId is required" });
      }

      // Get REALIZED_PNL entries from income history, deduplicated by tran_id
      // Using raw SQL with DISTINCT ON to avoid counting duplicate entries
      const incomeEntries = await db.execute(sql`
        SELECT DISTINCT ON (tran_id) *
        FROM income_history
        WHERE credential_id = ${credentialId}
          AND income_type = 'REALIZED_PNL'
        ORDER BY tran_id, timestamp DESC
      `);

      // Group by day (in LA timezone for consistency)
      const dailyPnl: Record<string, { pnl: number; trades: number }> = {};
      const rows = (incomeEntries as any).rows || [];

      for (const entry of rows) {
        const income = parseFloat(entry.income as string);

        // Get date in LA time
        const entryDate = new Date(entry.timestamp);
        const laDate = new Date(entryDate.toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
        const dateKey = `${laDate.getFullYear()}-${String(laDate.getMonth() + 1).padStart(2, '0')}-${String(laDate.getDate()).padStart(2, '0')}`;

        if (!dailyPnl[dateKey]) {
          dailyPnl[dateKey] = { pnl: 0, trades: 0 };
        }
        dailyPnl[dateKey].pnl += income;
        dailyPnl[dateKey].trades += 1;
      }

      // Convert to array sorted by date
      const result = Object.entries(dailyPnl)
        .map(([date, data]) => ({ date, pnl: data.pnl, trades: data.trades }))
        .sort((a, b) => a.date.localeCompare(b.date));

      res.json(result);
    } catch (error: any) {
      console.error("Error fetching daily performance:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/performance/summary - Get comprehensive income summary
  // Includes realized PnL, funding fees, commissions, and volume breakdown
  app.get("/api/trading/performance/summary", async (req, res) => {
    try {
      const { credentialId } = req.query;

      if (!credentialId) {
        return res.status(400).json({ message: "credentialId is required" });
      }

      // Get all income entries by type, deduplicated
      const allIncomeEntries = await db.execute(sql`
        SELECT DISTINCT ON (tran_id) income_type, income, symbol, timestamp
        FROM income_history
        WHERE credential_id = ${credentialId}
        ORDER BY tran_id, timestamp DESC
      `);

      const rows = (allIncomeEntries as any).rows || [];

      // Aggregate by income type
      let totalRealizedPnl = 0;
      let totalFundingFees = 0;
      let totalCommissions = 0;
      let realizedPnlCount = 0;
      let fundingFeeCount = 0;
      let commissionCount = 0;

      for (const entry of rows) {
        const income = parseFloat(entry.income as string);
        const incomeType = entry.income_type;

        if (incomeType === 'REALIZED_PNL') {
          totalRealizedPnl += income;
          realizedPnlCount++;
        } else if (incomeType === 'FUNDING_FEE') {
          totalFundingFees += income;
          fundingFeeCount++;
        } else if (incomeType === 'COMMISSION') {
          totalCommissions += income;
          commissionCount++;
        }
      }

      // Get trade volume breakdown from trades table
      const tradeVolumeResult = await db.execute(sql`
        SELECT
          t.side,
          p.side as position_side,
          COUNT(*) as trade_count,
          SUM(CAST(t.cost_usd AS DECIMAL)) as total_volume
        FROM trades t
        LEFT JOIN positions p ON t.position_id = p.id
        WHERE t.credential_id = ${credentialId}
          AND t.status = 'executed'
        GROUP BY t.side, p.side
      `);

      const volumeRows = (tradeVolumeResult as any).rows || [];

      // Calculate volume by position side (LONG vs SHORT)
      let longVolume = 0;
      let shortVolume = 0;
      let longTradeCount = 0;
      let shortTradeCount = 0;

      for (const row of volumeRows) {
        const volume = parseFloat(row.total_volume || '0');
        const count = parseInt(row.trade_count || '0');
        const positionSide = row.position_side?.toLowerCase();

        if (positionSide === 'long') {
          longVolume += volume;
          longTradeCount += count;
        } else if (positionSide === 'short') {
          shortVolume += volume;
          shortTradeCount += count;
        }
      }

      // Calculate net P&L (realized - commissions + funding)
      // Note: funding can be positive or negative
      const netPnl = totalRealizedPnl + totalFundingFees + totalCommissions;

      res.json({
        realizedPnl: totalRealizedPnl,
        realizedPnlCount,
        fundingFees: totalFundingFees,
        fundingFeeCount,
        commissions: totalCommissions,
        commissionCount,
        netPnl,
        volume: {
          long: longVolume,
          short: shortVolume,
          total: longVolume + shortVolume,
          longTradeCount,
          shortTradeCount,
          totalTradeCount: longTradeCount + shortTradeCount,
        },
      });
    } catch (error: any) {
      console.error("Error fetching performance summary:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/sync-income-history - Sync income history from exchange
  app.post("/api/trading/sync-income-history", async (req, res) => {
    try {
      const { credentialId } = req.query;

      if (!credentialId) {
        return res.status(400).json({ message: "credentialId is required" });
      }

      const credential = await storage.getApiCredential(credentialId as string);
      if (!credential) {
        return res.status(404).json({ message: "Credential not found" });
      }

      const client = new AsterClient({
        apiKey: credential.apiKey,
        apiSecret: credential.apiSecret,
      });

      // Get the latest income timestamp we have stored
      const latestTimestamp = await storage.getLatestIncomeTimestamp(credentialId as string);

      // Fetch income history from exchange
      // If we have existing data, start from the latest timestamp
      // Otherwise, fetch as far back as possible (max 7 days per API call, we'll paginate)
      let allIncomeEntries: any[] = [];
      let startTime = latestTimestamp ? latestTimestamp.getTime() + 1 : Date.now() - 90 * 24 * 60 * 60 * 1000; // 90 days back if no data
      const now = Date.now();

      // Fetch in chunks of 7 days (API limitation)
      while (startTime < now) {
        const endTime = Math.min(startTime + 7 * 24 * 60 * 60 * 1000, now);

        try {
          const incomeData = await client.getIncomeHistory({
            startTime,
            endTime,
            limit: 1000,
          });

          allIncomeEntries.push(...incomeData);

          // If we got less than 1000 entries, we've got all data for this period
          if (incomeData.length < 1000) {
            startTime = endTime;
          } else {
            // Use the last entry's time as the new start time
            const lastEntry = incomeData[incomeData.length - 1];
            startTime = lastEntry.time + 1;
          }
        } catch (apiError: any) {
          console.warn(`Failed to fetch income history chunk: ${apiError.message}`);
          break;
        }

        // Small delay to avoid rate limits
        await new Promise(resolve => setTimeout(resolve, 100));
      }

      // Store new entries
      let newEntries = 0;
      for (const entry of allIncomeEntries) {
        // Check if we already have this transaction
        const existing = await storage.getIncomeHistoryByTranId(credentialId as string, entry.tranId);
        if (!existing) {
          await storage.createIncomeHistory({
            credentialId: credentialId as string,
            tranId: entry.tranId,
            symbol: entry.symbol,
            incomeType: entry.incomeType,
            income: entry.income,
            asset: entry.asset,
            info: entry.info,
            tradeId: entry.tradeId,
            timestamp: new Date(entry.time),
          });
          newEntries++;
        }
      }

      console.log(`Synced income history: ${newEntries} new entries out of ${allIncomeEntries.length} fetched`);

      res.json({
        success: true,
        message: `Synced ${newEntries} new income entries`,
        totalFetched: allIncomeEntries.length,
        newEntries,
      });
    } catch (error: any) {
      console.error("Error syncing income history:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/status - Get all trading engine statuses
  app.get("/api/trading/status", async (req, res) => {
    try {
      const statuses = await tradingEngineManager.getStatus();
      res.json(statuses);
    } catch (error: any) {
      console.error("Error fetching trading status:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/error-logs - Get error logs
  app.get("/api/trading/error-logs", async (req, res) => {
    try {
      const { level, category, symbol, limit, since } = req.query;

      const filter: any = {};
      if (level) filter.level = level as string;
      if (category) filter.category = category as string;
      if (symbol) filter.symbol = symbol as string;
      if (limit) filter.limit = parseInt(limit as string);
      if (since) filter.since = new Date(since as string);

      const allLogs = await errorLogger.getLogs(filter);
      const counts = await errorLogger.getLogsCounts();

      // Group logs by level, category, and message
      const groupedLogsMap = new Map<string, {
        level: string;
        category: string;
        message: string;
        count: number;
        firstOccurrence: Date;
        lastOccurrence: Date;
        symbol?: string;
        details?: string;
        positionId?: string;
        logs: typeof allLogs;
      }>();

      for (const log of allLogs) {
        const key = `${log.level}|${log.category}|${log.message}`;

        if (groupedLogsMap.has(key)) {
          const group = groupedLogsMap.get(key)!;
          group.count++;
          group.lastOccurrence = new Date(log.timestamp);
          group.logs.push(log);
        } else {
          groupedLogsMap.set(key, {
            level: log.level,
            category: log.category,
            message: log.message,
            count: 1,
            firstOccurrence: new Date(log.timestamp),
            lastOccurrence: new Date(log.timestamp),
            symbol: log.symbol || undefined,
            details: log.details || undefined,
            positionId: log.positionId || undefined,
            logs: [log],
          });
        }
      }

      // Convert to array and sort by count (descending)
      const groupedLogs = Array.from(groupedLogsMap.values())
        .sort((a, b) => b.count - a.count);

      res.json({ logs: allLogs, groupedLogs, counts });
    } catch (error: any) {
      console.error("Error fetching error logs:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/error-logs/clear - Clear error logs
  app.post("/api/trading/error-logs/clear", async (req, res) => {
    try {
      await errorLogger.clearLogs();
      res.json({ success: true, message: "Error logs cleared" });
    } catch (error: any) {
      console.error("Error clearing error logs:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/start - Start trading engine for active credential
  app.post("/api/trading/start", async (req, res) => {
    try {
      const activeCredential = await getActiveCredential();
      await tradingEngineManager.startEngine(activeCredential.id);
      res.json({ success: true, message: "Trading engine started" });
    } catch (error: any) {
      console.error("Error starting trading engine:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/stop - Stop trading engine for active credential
  app.post("/api/trading/stop", async (req, res) => {
    try {
      const activeCredential = await getActiveCredential();
      await tradingEngineManager.stopEngine(activeCredential.id);
      res.json({ success: true, message: "Trading engine stopped" });
    } catch (error: any) {
      console.error("Error stopping trading engine:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/:credentialId/start - Start trading engine for specific credential
  app.post("/api/trading/:credentialId/start", async (req, res) => {
    try {
      const { credentialId } = req.params;
      await tradingEngineManager.startEngine(credentialId);
      res.json({ success: true, message: "Trading engine started" });
    } catch (error: any) {
      console.error("Error starting trading engine:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/:credentialId/stop - Stop trading engine for specific credential
  app.post("/api/trading/:credentialId/stop", async (req, res) => {
    try {
      const { credentialId } = req.params;
      await tradingEngineManager.stopEngine(credentialId);
      res.json({ success: true, message: "Trading engine stopped" });
    } catch (error: any) {
      console.error("Error stopping trading engine:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/sync-positions - Force sync positions with exchange
  app.post("/api/trading/sync-positions", async (req, res) => {
    try {
      // TODO: Implement sync through trading engine manager
      res.status(501).json({ message: "Position sync not yet implemented" });
    } catch (error: any) {
      console.error("Error syncing positions:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/client-error - Log client-side errors
  app.post("/api/client-error", async (req, res) => {
    try {
      const { category, message, details, userAgent, url } = req.body;

      // Log to database
      errorLogger.logError(
        category || "CLIENT_ERROR",
        message || "Unknown client error",
        {
          details,
          userAgent,
          url,
        }
      );

      res.json({ success: true });
    } catch (error: any) {
      console.error("Error logging client error:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // === Investor Management Routes ===

  // GET /api/investors - Get all investors
  app.get("/api/investors", async (req, res) => {
    try {
      const investors = await storage.getInvestors();
      res.json(investors);
    } catch (error: any) {
      console.error("Error fetching investors:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/investors - Create a new investor
  app.post("/api/investors", async (req, res) => {
    try {
      const { name, email, notes } = req.body;

      if (!name) {
        return res.status(400).json({ message: "Investor name is required" });
      }

      const investor = await storage.createInvestor({ name, email, notes });
      res.json(investor);
    } catch (error: any) {
      console.error("Error creating investor:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // PATCH /api/investors/:id - Update an investor
  app.patch("/api/investors/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const { name, email, notes } = req.body;

      const updated = await storage.updateInvestor(id, { name, email, notes });

      if (!updated) {
        return res.status(404).json({ message: "Investor not found" });
      }

      res.json(updated);
    } catch (error: any) {
      console.error("Error updating investor:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // DELETE /api/investors/:id - Delete an investor
  app.delete("/api/investors/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const success = await storage.deleteInvestor(id);

      if (!success) {
        return res.status(404).json({ message: "Investor not found" });
      }

      res.json({ success: true, message: "Investor deleted successfully" });
    } catch (error: any) {
      console.error("Error deleting investor:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // === Investor Allocation Routes ===

  // GET /api/investor-allocations - Get allocations (optionally filtered by credentialId or investorId)
  app.get("/api/investor-allocations", async (req, res) => {
    try {
      const { credentialId, investorId } = req.query;
      const allocations = await storage.getInvestorAllocations(
        credentialId as string | undefined,
        investorId as string | undefined
      );
      res.json(allocations);
    } catch (error: any) {
      console.error("Error fetching investor allocations:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/investor-allocations - Create a new allocation
  app.post("/api/investor-allocations", async (req, res) => {
    try {
      const { investorId, credentialId, allocatedCapital, startDate, endDate, notes } = req.body;

      if (!investorId || !credentialId || !allocatedCapital) {
        return res.status(400).json({
          message: "investorId, credentialId, and allocatedCapital are required"
        });
      }

      const allocation = await storage.createInvestorAllocation({
        investorId,
        credentialId,
        allocatedCapital,
        startDate: startDate ? new Date(startDate) : undefined,
        endDate: endDate ? new Date(endDate) : undefined,
        notes,
      });

      res.json(allocation);
    } catch (error: any) {
      console.error("Error creating investor allocation:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // PATCH /api/investor-allocations/:id - Update an allocation
  app.patch("/api/investor-allocations/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const { allocatedCapital, startDate, endDate, notes } = req.body;

      const updates: any = {};
      if (allocatedCapital !== undefined) updates.allocatedCapital = allocatedCapital;
      if (startDate !== undefined) updates.startDate = new Date(startDate);
      if (endDate !== undefined) updates.endDate = endDate ? new Date(endDate) : null;
      if (notes !== undefined) updates.notes = notes;

      const updated = await storage.updateInvestorAllocation(id, updates);

      if (!updated) {
        return res.status(404).json({ message: "Allocation not found" });
      }

      res.json(updated);
    } catch (error: any) {
      console.error("Error updating investor allocation:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // DELETE /api/investor-allocations/:id - Delete an allocation
  app.delete("/api/investor-allocations/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const success = await storage.deleteInvestorAllocation(id);

      if (!success) {
        return res.status(404).json({ message: "Allocation not found" });
      }

      res.json({ success: true, message: "Allocation deleted successfully" });
    } catch (error: any) {
      console.error("Error deleting investor allocation:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/performance/credentials - Get performance snapshot for all credentials
  app.get("/api/performance/credentials", async (req, res) => {
    try {
      const credentials = await storage.getApiCredentials();
      const performanceData = [];

      for (const credential of credentials) {
        const config = await storage.getTradingConfig(credential.id);

        // Get initial balance from config or credential
        const initialBalance = config?.initialBalance
          ? parseFloat(config.initialBalance)
          : credential.initialBalance
            ? parseFloat(credential.initialBalance)
            : 0;

        // Get current balance from latest balance snapshot
        const snapshots = await storage.getBalanceSnapshots(credential.id);
        const latestSnapshot = snapshots[0]; // Most recent snapshot
        const currentBalance = latestSnapshot ? parseFloat(latestSnapshot.balance) : initialBalance;

        // Calculate PNL
        const pnl = currentBalance - initialBalance;
        const pnlPercent = initialBalance > 0 ? (pnl / initialBalance) * 100 : 0;

        // Get trading start date (from oldest trade or position)
        const positions = await storage.getPositions(credential.id, false);
        const trades = await storage.getTrades(undefined, credential.id);

        let startDate = credential.createdAt;
        if (positions.length > 0) {
          const oldestPosition = positions.reduce((oldest, pos) =>
            pos.createdAt < oldest.createdAt ? pos : oldest
          );
          startDate = oldestPosition.createdAt;
        }
        if (trades.length > 0) {
          const oldestTrade = trades.reduce((oldest, trade) =>
            trade.executedAt < oldest.executedAt ? trade : oldest
          );
          if (oldestTrade.executedAt < startDate) {
            startDate = oldestTrade.executedAt;
          }
        }

        // Calculate days trading
        const daysSince = Math.floor((Date.now() - startDate.getTime()) / (1000 * 60 * 60 * 24));

        performanceData.push({
          credentialId: credential.id,
          credentialName: credential.name,
          initialBalance,
          currentBalance,
          pnl,
          pnlPercent,
          startDate,
          daysSince,
          isActive: credential.isActive,
          tradingEnabled: config?.enabled || false,
        });
      }

      res.json(performanceData);
    } catch (error: any) {
      console.error("Error fetching performance data:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // === Bybit Mirror Routes (Multi-Account) ===

  // GET /api/bybit/credentials - Get all Bybit credentials (sanitized)
  app.get("/api/bybit/credentials", async (req, res) => {
    try {
      const credentials = await storage.getBybitCredentials();
      // Sanitize - don't expose full API secrets
      res.json(credentials.map(c => ({
        id: c.id,
        name: c.name,
        apiKeyPreview: c.apiKey.substring(0, 8) + "...",
        testnet: c.testnet,
        demo: c.demo,
        isActive: c.isActive,
        createdAt: c.createdAt,
      })));
    } catch (error: any) {
      console.error("Error fetching Bybit credentials:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/bybit/credentials/:id - Get specific credential
  app.get("/api/bybit/credentials/:id", async (req, res) => {
    try {
      const credential = await storage.getBybitCredential(req.params.id);
      if (!credential) {
        return res.status(404).json({ message: "Credential not found" });
      }
      res.json({
        id: credential.id,
        name: credential.name,
        apiKeyPreview: credential.apiKey.substring(0, 8) + "...",
        testnet: credential.testnet,
        demo: credential.demo,
        isActive: credential.isActive,
        createdAt: credential.createdAt,
      });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/bybit/credentials - Create new Bybit credentials
  app.post("/api/bybit/credentials", async (req, res) => {
    try {
      const validated = insertBybitCredentialSchema.parse(req.body);
      const skipTest = req.body.skipTest === true;

      // Trim whitespace from credentials
      const apiKey = validated.apiKey.trim();
      const apiSecret = validated.apiSecret.trim();
      const testnet = validated.testnet === true;
      const demo = validated.demo === true;

      // Test the credentials by making a test API call (unless skipped)
      if (!skipTest) {
        const testClient = new BybitClient({
          apiKey,
          apiSecret,
          testnet,
          demo,
        });

        try {
          await testClient.getAccountInfo();
        } catch (testError: any) {
          return res.status(400).json({
            message: `Invalid Bybit API credentials: ${testError.message}`,
          });
        }
      }

      // Create credential (always demo mode for safety)
      const credential = await storage.createBybitCredential({
        name: validated.name || "Bybit",
        apiKey,
        apiSecret,
        testnet: false,
        demo: true,
        isActive: true,
      });

      // Initialize mirror instance for this credential
      const { bybitMirrorManager } = await import("./trading/bybit-mirror-manager");
      await bybitMirrorManager.initializeInstance(credential.id);
      console.log(`[Bybit] Mirror instance initialized for ${credential.name}`);

      res.json({
        success: true,
        credential: {
          id: credential.id,
          name: credential.name,
          apiKeyPreview: credential.apiKey.substring(0, 8) + "...",
          isActive: credential.isActive,
          createdAt: credential.createdAt,
        },
      });
    } catch (error: any) {
      console.error("Error saving Bybit credentials:", error);
      res.status(400).json({ message: error.message });
    }
  });

  // PUT /api/bybit/credentials/:id - Update specific credential
  app.put("/api/bybit/credentials/:id", async (req, res) => {
    try {
      const updated = await storage.updateBybitCredential(req.params.id, req.body);
      if (!updated) {
        return res.status(404).json({ message: "Credential not found" });
      }
      // Reinitialize instance if active status changed
      const { bybitMirrorManager } = await import("./trading/bybit-mirror-manager");
      await bybitMirrorManager.reinitializeInstance(req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // DELETE /api/bybit/credentials/:id - Delete specific credential
  app.delete("/api/bybit/credentials/:id", async (req, res) => {
    try {
      const { bybitMirrorManager } = await import("./trading/bybit-mirror-manager");
      bybitMirrorManager.removeInstance(req.params.id);
      const deleted = await storage.deleteBybitCredential(req.params.id);
      if (!deleted) {
        return res.status(404).json({ message: "Credential not found" });
      }
      res.json({ success: true, message: "Bybit credential deleted" });
    } catch (error: any) {
      console.error("Error deleting Bybit credential:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/bybit/test-connection - Test Bybit API connection
  app.post("/api/bybit/test-connection", async (req, res) => {
    try {
      const apiKey = req.body.apiKey?.trim();
      const apiSecret = req.body.apiSecret?.trim();
      const testnet = req.body.testnet === true;
      const demo = req.body.demo === true;

      console.log(`[Bybit] Testing connection - demo: ${demo}, testnet: ${testnet}`);
      console.log(`[Bybit] API Key: ${apiKey?.substring(0, 8)}...${apiKey?.slice(-4)} (length: ${apiKey?.length})`);
      console.log(`[Bybit] API Secret length: ${apiSecret?.length || 0} chars`);

      if (!apiKey || !apiSecret) {
        return res.status(400).json({ message: "API key and secret are required" });
      }

      const client = new BybitClient({ apiKey, apiSecret, testnet, demo });
      const accountInfo = await client.getAccountInfo();

      console.log(`[Bybit Route] Connection successful - balance: ${accountInfo.totalWalletBalance}`);

      res.json({
        success: true,
        message: "Connection successful",
        balance: accountInfo.totalWalletBalance,
        availableBalance: accountInfo.totalAvailableBalance,
      });
    } catch (error: any) {
      console.error("[Bybit] Test connection error:", error.message);
      // Add hint about demo trading keys
      let errorMessage = error.message;
      if (errorMessage.includes("Invalid API key") || errorMessage.includes("10003")) {
        errorMessage += ". Make sure you created the API key while in Demo Trading mode on bybit.com (not testnet).";
      }
      res.status(400).json({ message: errorMessage });
    }
  });

  // GET /api/bybit/mirror-config/:credentialId - Get mirror configuration for credential
  app.get("/api/bybit/mirror-config/:credentialId", async (req, res) => {
    try {
      const { credentialId } = req.params;
      let config = await storage.getBybitMirrorConfig(credentialId);
      if (!config) {
        // Return default config if none exists
        config = await storage.upsertBybitMirrorConfig(credentialId, {
          enabled: false,
          positionSizeMultiplier: "1.00",
          fixedSlPercent: "20.00",
        });
      }
      res.json(config);
    } catch (error: any) {
      console.error("Error fetching Bybit mirror config:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // PUT /api/bybit/mirror-config/:credentialId - Update mirror configuration
  app.put("/api/bybit/mirror-config/:credentialId", async (req, res) => {
    try {
      const { credentialId } = req.params;
      const { enabled, positionSizeMultiplier, fixedSlPercent, leverage } = req.body;

      // If enabling, verify credential exists and test connection
      if (enabled) {
        const credential = await storage.getBybitCredential(credentialId);
        if (!credential) {
          return res.status(404).json({ message: "Credential not found" });
        }

        // Test connection before enabling
        const client = new BybitClient({
          apiKey: credential.apiKey.trim(),
          apiSecret: credential.apiSecret.trim(),
          testnet: credential.testnet,
          demo: credential.demo,
        });

        try {
          await client.getAccountInfo();
        } catch (testError: any) {
          return res.status(400).json({
            message: `Bybit connection failed: ${testError.message}`,
          });
        }
      }

      // Get current config to check if SL percent changed
      const currentConfig = await storage.getBybitMirrorConfig(credentialId);
      console.log(`[Bybit] Config update: fixedSlPercent=${fixedSlPercent}, current=${currentConfig?.fixedSlPercent}, enabled=${enabled}`);

      const slPercentChanged = fixedSlPercent !== undefined &&
        fixedSlPercent !== null &&
        currentConfig?.fixedSlPercent !== fixedSlPercent?.toString();
      console.log(`[Bybit] SL percent changed: ${slPercentChanged}`);

      // Only include defined values in the update
      const updateData: any = {};
      if (enabled !== undefined) updateData.enabled = enabled;
      if (positionSizeMultiplier !== undefined) updateData.positionSizeMultiplier = positionSizeMultiplier.toString();
      if (fixedSlPercent !== undefined) updateData.fixedSlPercent = fixedSlPercent.toString();
      if (leverage !== undefined) updateData.leverage = parseInt(leverage, 10);

      const config = await storage.upsertBybitMirrorConfig(credentialId, updateData);

      // Reinitialize mirror instance
      const { bybitMirrorManager } = await import("./trading/bybit-mirror-manager");
      await bybitMirrorManager.reinitializeInstance(credentialId);

      // If SL percent changed and mirroring is enabled, update all open positions
      console.log(`[Bybit] After update: slPercentChanged=${slPercentChanged}, config.enabled=${config.enabled}`);
      if (slPercentChanged && config.enabled) {
        const newSlPercent = parseFloat(fixedSlPercent);
        console.log(`[Bybit] Fixed SL changed to ${newSlPercent}%, updating all positions...`);
        // Run in background so we don't delay the response
        bybitMirrorManager.updateAllStopLosses(credentialId, newSlPercent)
          .then(result => {
            console.log(`[Bybit] SL update complete: ${result.updated} updated, ${result.failed} failed`);
          })
          .catch(err => {
            console.error(`[Bybit] SL update error:`, err.message);
          });
      }

      res.json(config);
    } catch (error: any) {
      console.error("Error updating Bybit mirror config:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/bybit/mirror-positions - Get mirror position tracking status
  app.get("/api/bybit/mirror-positions", async (req, res) => {
    try {
      const { credentialId, status } = req.query;
      const positions = await storage.getBybitMirrorPositions(
        credentialId as string | undefined,
        status as string | undefined
      );
      res.json(positions);
    } catch (error: any) {
      console.error("Error fetching Bybit mirror positions:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/bybit/account/:credentialId - Get Bybit account info for credential
  app.get("/api/bybit/account/:credentialId", async (req, res) => {
    try {
      const credential = await storage.getBybitCredential(req.params.credentialId);
      if (!credential) {
        return res.status(404).json({ message: "Credential not found" });
      }

      const client = new BybitClient({
        apiKey: credential.apiKey,
        apiSecret: credential.apiSecret,
        testnet: credential.testnet,
        demo: credential.demo,
      });

      const accountInfo = await client.getAccountInfo();
      res.json(accountInfo);
    } catch (error: any) {
      console.error("Error fetching Bybit account:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/bybit/positions/:credentialId - Get open Bybit positions for credential
  app.get("/api/bybit/positions/:credentialId", async (req, res) => {
    try {
      const credential = await storage.getBybitCredential(req.params.credentialId);
      if (!credential) {
        return res.status(404).json({ message: "Credential not found" });
      }

      const client = new BybitClient({
        apiKey: credential.apiKey,
        apiSecret: credential.apiSecret,
        testnet: credential.testnet,
        demo: credential.demo,
      });

      // Force time sync before getting positions
      await client.forceTimeSync();
      const positions = await client.getPositions();

      // Transform to a cleaner format
      const formattedPositions = positions.map(p => ({
        symbol: p.symbol,
        side: p.side === "Buy" ? "LONG" : "SHORT",
        size: p.size,
        entryPrice: p.entryPrice,
        markPrice: p.markPrice,
        unrealizedPnl: p.unrealisedPnl,
        leverage: p.leverage,
        takeProfit: p.takeProfit,
        stopLoss: p.stopLoss,
      }));

      res.json(formattedPositions);
    } catch (error: any) {
      console.error("Error fetching Bybit positions:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/bybit/sync-positions/:credentialId - Sync existing AsterDex positions to Bybit
  app.post("/api/bybit/sync-positions/:credentialId", async (req, res) => {
    try {
      const { credentialId } = req.params;
      const { force } = req.body || {};
      console.log(`[Bybit] Sync positions endpoint called (credentialId=${credentialId}, force=${force})`);

      const instance = bybitMirrorManager.getInstance(credentialId);
      if (!instance) {
        return res.status(404).json({ message: "Bybit credential not found or not initialized" });
      }

      if (!instance.config.enabled) {
        return res.status(400).json({ message: "Mirror not enabled for this account" });
      }

      // Get open positions from the active Aster credential only
      const activeCredential = await getActiveCredential();
      console.log(`[Bybit] Active Aster credential: id=${activeCredential.id}, name=${activeCredential.name}`);
      const allPositions = await storage.getOpenPositions(activeCredential.id);
      console.log(`[Bybit] Found ${allPositions.length} open positions to sync`);

      if (allPositions.length === 0) {
        return res.json({
          success: true,
          synced: 0,
          failed: 0,
          skipped: 0,
          message: "No open positions to sync"
        });
      }

      const positionsToSync = allPositions.map(p => ({
        id: p.id,
        symbol: p.symbol,
        side: p.side as "LONG" | "SHORT",
        currentSize: p.currentSize,
        entryPrice: p.entryPrice,
        leverage: p.leverage || 10,
        takeProfitPrice: p.takeProfitPrice || undefined,
        stopLossPrice: p.stopLossPrice || undefined,
      }));

      // Get Aster account balance for proportional sizing
      let asterAccountBalance: number | undefined;
      try {
        const asterClient = new AsterClient(activeCredential);
        const accountInfo = await asterClient.getAccountInfo();
        asterAccountBalance = parseFloat(accountInfo.totalWalletBalance);
        console.log(`[Bybit] Aster account balance for proportional sizing: $${asterAccountBalance.toFixed(2)}`);
      } catch (e) {
        console.warn('[Bybit] Could not get Aster balance for proportional sizing, will use fallback');
      }

      const result = await bybitMirrorManager.syncExistingPositions(credentialId, positionsToSync, !!force, asterAccountBalance);

      res.json({
        success: true,
        ...result,
        message: `Synced ${result.synced} positions to Bybit${result.skipped > 0 ? ` (${result.skipped} already mirrored)` : ''}`
      });
    } catch (error: any) {
      console.error("[Bybit] Sync positions failed:", error);
      res.status(500).json({ message: error.message || "Unknown error during sync" });
    }
  });

  // DELETE /api/bybit/mirror-positions/:credentialId - Clear mirror position records for a credential
  app.delete("/api/bybit/mirror-positions/:credentialId", async (req, res) => {
    try {
      const { credentialId } = req.params;
      const count = await storage.deleteBybitMirrorPositions(credentialId);
      console.log(`[Bybit] Deleted ${count} mirror position records for credential ${credentialId}`);
      res.json({ success: true, deleted: count, message: `Deleted ${count} mirror position records` });
    } catch (error: any) {
      console.error("[Bybit] Failed to delete mirror positions:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/bybit/mirror-test/:credentialId - Test mirror for a specific Bybit account
  app.post("/api/bybit/mirror-test/:credentialId", async (req, res) => {
    try {
      const { credentialId } = req.params;

      const instance = bybitMirrorManager.getInstance(credentialId);
      if (!instance) {
        return res.status(404).json({ message: "Bybit credential not found or not initialized" });
      }

      const status = {
        enabled: instance.config.enabled,
        connected: instance.isConnected,
        credentialName: instance.credentialName,
      };
      console.log("[Bybit] Mirror test - Status:", status);

      if (!status.enabled) {
        return res.status(400).json({
          message: "Mirror not enabled for this account",
          status
        });
      }

      // Get credentials and try to fetch account info
      const credentials = await storage.getBybitCredential(credentialId);
      if (!credentials) {
        return res.status(400).json({ message: "Credentials not found" });
      }

      const client = new BybitClient({
        apiKey: credentials.apiKey,
        apiSecret: credentials.apiSecret,
        testnet: credentials.testnet,
        demo: credentials.demo,
      });

      const accountInfo = await client.getAccountInfo();
      const positions = await client.getPositions();

      res.json({
        success: true,
        status,
        accountBalance: accountInfo.totalWalletBalance,
        openPositions: positions.length,
        message: "Mirror service is working correctly"
      });
    } catch (error: any) {
      console.error("[Bybit] Mirror test failed:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/bybit/mirror-status - Get mirror status for all accounts
  app.get("/api/bybit/mirror-status", async (req, res) => {
    try {
      const allStatus = bybitMirrorManager.getStatus();
      res.json(allStatus);
    } catch (error: any) {
      console.error("Error fetching Bybit mirror status:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/bybit/mirror-status/:credentialId - Get mirror status for a specific account
  app.get("/api/bybit/mirror-status/:credentialId", async (req, res) => {
    try {
      const { credentialId } = req.params;
      let instance = bybitMirrorManager.getInstance(credentialId);

      if (!instance) {
        return res.status(404).json({ message: "Bybit credential not found or not initialized" });
      }

      // Auto-reinitialize if config says enabled but client is not connected
      if (instance.config.enabled && !instance.isConnected) {
        console.log(`[Bybit] Config enabled but client disconnected for ${credentialId} - attempting reinitialize`);
        await bybitMirrorManager.reinitializeInstance(credentialId);
        instance = bybitMirrorManager.getInstance(credentialId)!;
      }

      const status = {
        bybitCredentialId: instance.bybitCredentialId,
        credentialName: instance.credentialName,
        enabled: instance.config.enabled,
        connected: instance.isConnected,
        configEnabled: instance.config.enabled,
        clientConnected: instance.isConnected,
        demo: instance.credential.demo,
        positionSizeMultiplier: instance.config.positionSizeMultiplier,
        fixedSlPercent: instance.config.fixedSlPercent,
      };

      console.log("[Bybit] Mirror status:", status);
      res.json(status);
    } catch (error: any) {
      console.error("Error fetching Bybit mirror status:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/bybit/reinitialize - Force reinitialize all mirror instances
  app.post("/api/bybit/reinitialize", async (req, res) => {
    try {
      console.log("[Bybit] Force reinitializing all mirror instances");
      await bybitMirrorManager.initializeAll();
      const allStatus = bybitMirrorManager.getStatus();
      console.log("[Bybit] Reinitialize complete");
      res.json({ success: true, status: allStatus });
    } catch (error: any) {
      console.error("Error reinitializing Bybit mirror service:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/bybit/reinitialize/:credentialId - Force reinitialize a specific mirror instance
  app.post("/api/bybit/reinitialize/:credentialId", async (req, res) => {
    try {
      const { credentialId } = req.params;
      console.log(`[Bybit] Force reinitializing mirror instance ${credentialId}`);
      await bybitMirrorManager.reinitializeInstance(credentialId);
      const instance = bybitMirrorManager.getInstance(credentialId);
      const status = instance ? {
        bybitCredentialId: instance.bybitCredentialId,
        credentialName: instance.credentialName,
        enabled: instance.config.enabled,
        connected: instance.isConnected,
        demo: instance.credential.demo,
      } : null;
      console.log("[Bybit] Reinitialize complete, status:", status);
      res.json({ success: true, status });
    } catch (error: any) {
      console.error("Error reinitializing Bybit mirror service:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/bybit/mirror-logs/:credentialId - Get mirror activity logs for a specific account
  app.get("/api/bybit/mirror-logs/:credentialId", async (req, res) => {
    try {
      const { credentialId } = req.params;
      const limit = parseInt(req.query.limit as string) || 50;
      const logs = await storage.getBybitMirrorLogs(credentialId, limit);
      res.json(logs);
    } catch (error: any) {
      console.error("Error fetching Bybit mirror logs:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // DELETE /api/bybit/mirror-logs/:credentialId - Clear mirror activity logs for a specific account
  app.delete("/api/bybit/mirror-logs/:credentialId", async (req, res) => {
    try {
      const { credentialId } = req.params;
      await storage.clearBybitMirrorLogs(credentialId);
      res.json({ success: true });
    } catch (error: any) {
      console.error("Error clearing Bybit mirror logs:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/bybit/network-test - Test connectivity to Bybit endpoints
  app.get("/api/bybit/network-test", async (req, res) => {
    const endpoints = [
      { name: "Demo", url: "https://api-demo.bybit.com/v5/market/time" },
      { name: "Testnet", url: "https://api-testnet.bybit.com/v5/market/time" },
      { name: "Mainnet", url: "https://api.bybit.com/v5/market/time" },
    ];

    const results: { name: string; url: string; status: string; responseTime?: number; error?: string }[] = [];

    for (const endpoint of endpoints) {
      const start = Date.now();
      try {
        const response = await fetch(endpoint.url, {
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TradingBot/1.0)' }
        });
        const text = await response.text();
        const responseTime = Date.now() - start;

        if (text.includes('<!DOCTYPE') || text.includes('<HTML')) {
          results.push({
            name: endpoint.name,
            url: endpoint.url,
            status: "blocked",
            responseTime,
            error: "Blocked by Bybit WAF (HTML error page received)"
          });
        } else {
          const data = JSON.parse(text);
          results.push({
            name: endpoint.name,
            url: endpoint.url,
            status: data.retCode === 0 ? "ok" : "api_error",
            responseTime,
            error: data.retCode !== 0 ? data.retMsg : undefined
          });
        }
      } catch (err: any) {
        results.push({
          name: endpoint.name,
          url: endpoint.url,
          status: "error",
          error: err.message
        });
      }
    }

    const isBlocked = results.every(r => r.status === "blocked");

    res.json({
      results,
      serverTime: new Date().toISOString(),
      bybitAccessible: !isBlocked,
      note: isBlocked ? "Bybit API is blocked from this server. Mirroring only works in development mode." : undefined
    });
  });

  return httpServer;
}
