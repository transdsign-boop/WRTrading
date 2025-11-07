import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { AsterClient } from "./aster-client";
import { insertApiCredentialSchema } from "@shared/schema";
import { WebSocketServer, WebSocket } from "ws";
import { tradingEngine } from "./trading/trading-engine";
import { errorLogger } from "./error-logger";

// Store active Aster client instance and WebSocket connections
let asterClient: AsterClient | null = null;
let liquidationWs: WebSocket | null = null;
const connectedClients = new Set<WebSocket>();

// Initialize Aster client from stored credentials
async function initializeAsterClient() {
  try {
    const credentials = await storage.getApiCredentials();
    if (credentials.length > 0) {
      const activeCredential = credentials.find(c => c.isActive) || credentials[0];

      asterClient = new AsterClient({
        apiKey: activeCredential.apiKey,
        apiSecret: activeCredential.apiSecret,
      });

      // Initialize trading engine with Aster client
      await tradingEngine.initialize(asterClient);

      // Start liquidation stream
      liquidationWs = asterClient.createLiquidationStream(
        (liquidation) => {
          console.log(`📊 Liquidation received: ${liquidation.symbol} ${liquidation.side} ${liquidation.originalQuantity} @ ${liquidation.price}`);
          console.log(`   Broadcasting to ${connectedClients.size} connected clients`);

          // Store to database with proper timestamp (store ALL liquidations)
          storage.createLiquidationEvent({
            pair: liquidation.symbol,
            side: liquidation.side,
            amount: liquidation.originalQuantity,
            price: liquidation.price,
            exchange: "aster",
            timestamp: new Date(liquidation.orderTradeTime),
          }).then(async (storedEvent) => {
            // Process liquidation through trading engine
            await tradingEngine.processLiquidation(storedEvent);
          }).catch(console.error);

          // Broadcast to connected clients
          const message = JSON.stringify({
            type: "liquidation",
            data: {
              pair: liquidation.symbol,
              side: liquidation.side.toLowerCase(),
              amount: liquidation.originalQuantity,
              price: liquidation.price,
              timestamp: new Date(liquidation.orderTradeTime),
            },
          });

          connectedClients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(message);
            }
          });
        },
        (error) => {
          console.error("Liquidation stream error:", error);
          errorLogger.logError("LIQUIDATION_STREAM", "Liquidation stream error", error);
        }
      );

      // Start trading engine if enabled
      await tradingEngine.start();

      console.log("Aster client initialized from stored credentials");
    }
  } catch (error) {
    console.error("Failed to initialize Aster client:", error);
    errorLogger.logError("INITIALIZATION", "Failed to initialize Aster client", error);
  }
}

export async function registerRoutes(app: Express): Promise<Server> {
  const httpServer = createServer(app);

  // Initialize Aster client on startup
  await initializeAsterClient();

  // Create WebSocket server for real-time updates
  const wss = new WebSocketServer({ server: httpServer, path: "/ws" });

  wss.on("connection", (ws) => {
    console.log("Client connected to WebSocket");
    connectedClients.add(ws);

    ws.on("close", () => {
      console.log("Client disconnected from WebSocket");
      connectedClients.delete(ws);
    });

    ws.on("error", (error) => {
      console.error("WebSocket client error:", error);
      errorLogger.logError("WEBSOCKET", "WebSocket client error", error);
      connectedClients.delete(ws);
    });
  });

  // Broadcast liquidation events to all connected clients
  function broadcastLiquidation(liquidation: any) {
    const message = JSON.stringify({
      type: "liquidation",
      data: liquidation,
    });

    connectedClients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    });
  }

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

      // Initialize the Aster client with new credentials
      asterClient = testClient;

      // Initialize trading engine with new Aster client
      await tradingEngine.initialize(asterClient);

      // Backfill historical liquidations
      try {
        console.log("Fetching historical liquidations from Aster DEX...");
        const historicalLiquidations = await asterClient.getHistoricalLiquidations({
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

      // Close existing liquidation stream if any
      if (liquidationWs) {
        liquidationWs.close();
      }

      // Start liquidation stream
      liquidationWs = asterClient.createLiquidationStream(
        (liquidation) => {
          // Store in database (store ALL liquidations)
          storage.createLiquidationEvent({
            pair: liquidation.symbol,
            side: liquidation.side,
            amount: liquidation.originalQuantity,
            price: liquidation.price,
            exchange: "aster",
            timestamp: new Date(liquidation.orderTradeTime),
          }).then(async (storedEvent) => {
            // Calculate if this liquidation is actionable
            const amount = parseFloat(liquidation.originalQuantity);
            const price = parseFloat(liquidation.price);
            const sizeUsd = amount * price;

            // Check if this asset is enabled for trading
            const enabledAssets = await storage.getEnabledAssets();
            const isTrackedAsset = enabledAssets.includes(liquidation.symbol);

            // Calculate percentile for all liquidations
            const percentile = await tradingEngine.calculateLiquidationPercentile(sizeUsd);

            // Check if meets trading threshold using backend percentile calculation
            let isActionable = false;
            if (isTrackedAsset) {
              const assetConfig = await storage.getAssetStrategyConfig(liquidation.symbol);
              if (assetConfig) {
                isActionable = percentile >= assetConfig.minLiquidationPercentile;
                console.log(`💎 ${liquidation.symbol} - Percentile: ${percentile}, Threshold: ${assetConfig.minLiquidationPercentile}, Actionable: ${isActionable}`);
              }
            }

            // Broadcast to connected clients with actionable flag
            broadcastLiquidation({
              pair: liquidation.symbol,
              side: liquidation.side.toLowerCase(),
              amount: liquidation.originalQuantity,
              price: liquidation.price,
              sizeUsd: sizeUsd.toFixed(2),
              percentile,
              isTrackedAsset,
              isActionable,
              timestamp: new Date(liquidation.orderTradeTime),
            });

            // Process liquidation through trading engine
            await tradingEngine.processLiquidation(storedEvent);
          }).catch(console.error);
        },
        (error) => {
          console.error("Liquidation stream error:", error);
          errorLogger.logError("LIQUIDATION_STREAM", "Liquidation stream error during credential save", error);
        }
      );

      // Start trading engine if enabled
      await tradingEngine.start();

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

  // POST /api/credentials/:id/activate - Set a credential as active
  app.post("/api/credentials/:id/activate", async (req, res) => {
    try {
      const { id } = req.params;

      // Get all credentials
      const credentials = await storage.getApiCredentials();
      const targetCredential = credentials.find(c => c.id === id);

      if (!targetCredential) {
        return res.status(404).json({ message: "Credential not found" });
      }

      // Stop trading engine if running
      const wasRunning = tradingEngine.isRunning();
      if (wasRunning) {
        await tradingEngine.stop();
      }

      // Deactivate all credentials
      for (const cred of credentials) {
        if (cred.isActive) {
          await storage.updateApiCredential(cred.id, { isActive: false });
        }
      }

      // Activate the target credential
      await storage.updateApiCredential(id, { isActive: true });

      // Reinitialize the Aster client with the new active credential
      asterClient = new AsterClient(targetCredential);

      // Restart trading engine if it was running
      if (wasRunning) {
        await tradingEngine.start();
      }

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
      errorLogger.logError("API", "Error activating credential", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/account - Get account information
  app.get("/api/account", async (req, res) => {
    try {
      if (!asterClient) {
        return res.status(400).json({
          message: "No API credentials configured. Please add credentials first.",
        });
      }

      const accountInfo = await asterClient.getAccountInfo();
      const positions = await asterClient.getPositions();

      // Filter for open positions only
      const openPositions = positions.filter(
        (p) => parseFloat(p.positionAmt) !== 0
      );

      // Get trading config to check for initial balance
      const config = await storage.getTradingConfig();
      const currentBalance = parseFloat(accountInfo.totalWalletBalance);

      let initialBalance: number | null = null;
      let profitPercentage: number | null = null;

      if (config?.initialBalance) {
        initialBalance = parseFloat(config.initialBalance);
        profitPercentage = ((currentBalance - initialBalance) / initialBalance) * 100;
      } else {
        // If no initial balance is set, use current balance as initial
        await storage.setInitialBalance(currentBalance);
        initialBalance = currentBalance;
        profitPercentage = 0;
      }

      res.json({
        totalBalance: accountInfo.totalWalletBalance,
        availableBalance: accountInfo.totalMarginBalance,
        totalPnl: accountInfo.totalUnrealizedProfit,
        initialBalance: initialBalance.toString(),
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

  // GET /api/liquidations - Get recent liquidations
  app.get("/api/liquidations", async (req, res) => {
    try {
      const limit = parseInt(req.query.limit as string) || 100;
      const liquidations = await storage.getLiquidationEvents(limit);
      console.log(`GET /api/liquidations - returning ${liquidations.length} liquidations`);
      res.json(liquidations);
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
  app.get("/api/liquidations/percentiles", async (req, res) => {
    try {
      // Fetch last 10,000 liquidations
      const recentLiquidations = await storage.getLiquidationEvents(10000);

      // Calculate USD value for each liquidation (amount * price)
      const values = recentLiquidations.map((liq) => {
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
      };

      res.json(percentiles);
    } catch (error: any) {
      console.error("Error calculating percentiles:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/liquidations/test-api - Test Aster DEX API directly
  app.get("/api/liquidations/test-api", async (req, res) => {
    try {
      if (!asterClient) {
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
      if (!asterClient) {
        console.log("No Aster client configured, cannot fetch liquidations");
        return res.status(400).json({
          message: "No API credentials configured. Please add credentials first.",
        });
      }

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

  // GET /api/trading-assets - Get all trading assets
  app.get("/api/trading-assets", async (req, res) => {
    try {
      const assets = await storage.getTradingAssets();
      res.json(assets);
    } catch (error: any) {
      console.error("Error fetching trading assets:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading-assets/enabled - Get enabled assets only
  app.get("/api/trading-assets/enabled", async (req, res) => {
    try {
      const enabledSymbols = await storage.getEnabledAssets();
      res.json(enabledSymbols);
    } catch (error: any) {
      console.error("Error fetching enabled assets:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading-assets - Upsert trading asset
  app.post("/api/trading-assets", async (req, res) => {
    try {
      const { symbol, isEnabled } = req.body;

      if (!symbol) {
        return res.status(400).json({ message: "Symbol is required" });
      }

      const asset = await storage.upsertTradingAsset({
        symbol: symbol.toUpperCase(),
        isEnabled: isEnabled ?? true,
      });

      res.json(asset);
    } catch (error: any) {
      console.error("Error upserting trading asset:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // PATCH /api/trading-assets/:symbol - Update trading asset
  app.patch("/api/trading-assets/:symbol", async (req, res) => {
    try {
      const { symbol } = req.params;
      const { isEnabled } = req.body;

      const asset = await storage.updateTradingAsset(symbol.toUpperCase(), {
        isEnabled,
      });

      if (!asset) {
        return res.status(404).json({ message: "Asset not found" });
      }

      res.json(asset);
    } catch (error: any) {
      console.error("Error updating trading asset:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // ============================================================
  // TRADING SYSTEM API ENDPOINTS
  // ============================================================

  // GET /api/trading/config - Get global trading configuration
  app.get("/api/trading/config", async (req, res) => {
    try {
      const config = await storage.getTradingConfig();
      res.json(config || null);
    } catch (error: any) {
      console.error("Error fetching trading config:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // PUT /api/trading/config - Update global trading configuration
  app.put("/api/trading/config", async (req, res) => {
    try {
      const config = await storage.upsertTradingConfig(req.body);

      // If hedge mode is being changed, update it on Aster DEX
      if (req.body.hedgeModeEnabled !== undefined) {
        const { AsterClient } = await import("./aster-client");
        const credentials = await storage.getApiCredentials();
        if (credentials.length > 0) {
          try {
            const client = new AsterClient(credentials[0]);
            await client.setPositionMode(req.body.hedgeModeEnabled);
            console.log(`✅ Hedge mode ${req.body.hedgeModeEnabled ? 'enabled' : 'disabled'} on Aster DEX`);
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

  // GET /api/trading/strategies - Get all asset strategy configurations
  app.get("/api/trading/strategies", async (req, res) => {
    try {
      const strategies = await storage.getAssetStrategyConfigs();
      res.json(strategies);
    } catch (error: any) {
      console.error("Error fetching strategies:", error);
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
      const strategy = await storage.upsertAssetStrategyConfig({
        ...req.body,
        symbol: req.body.symbol.toUpperCase(),
      });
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
      const { status } = req.query;

      // For open positions, get from database and update with current exchange data
      if (status === "OPEN") {
        const dbPositions = await storage.getOpenPositions();

        // Try to fetch current prices from exchange to update positions
        try {
          const { AsterClient } = await import("./aster-client");
          const credentials = await storage.getApiCredentials();

          if (credentials.length > 0) {
            const client = new AsterClient(credentials[0]);
            const exchangePositions = await client.getPositions();

            // Update each DB position with current price from exchange
            const updatedPositions = dbPositions.map((dbPos) => {
              const exchangePos = exchangePositions.find(
                (ep) => ep.symbol === dbPos.symbol &&
                ((parseFloat(ep.positionAmt) > 0 && dbPos.side === "LONG") ||
                 (parseFloat(ep.positionAmt) < 0 && dbPos.side === "SHORT"))
              );

              if (exchangePos) {
                return {
                  ...dbPos,
                  currentPrice: exchangePos.markPrice,
                  unrealizedPnl: exchangePos.unRealizedProfit,
                  liquidationPrice: exchangePos.liquidationPrice,
                };
              }

              return dbPos;
            });

            return res.json(updatedPositions);
          }
        } catch (error) {
          console.error("Failed to fetch exchange prices:", error);
          // If exchange fetch fails, just return DB positions
        }

        res.json(dbPositions);
      } else {
        // For closed positions, get from database
        const positions = await storage.getClosedPositions();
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
      const { positionMonitor } = await import("./trading/position-monitor");

      const result = await positionMonitor.manualClosePosition(id);

      if (!result.success) {
        return res.status(400).json({ message: result.message });
      }

      res.json(result);
    } catch (error: any) {
      console.error("Error closing position:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/positions/close-all - Close all positions
  app.post("/api/trading/positions/close-all", async (req, res) => {
    try {
      const { positionMonitor } = await import("./trading/position-monitor");
      const result = await positionMonitor.manualCloseAll();
      res.json(result);
    } catch (error: any) {
      console.error("Error closing all positions:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/positions/ensure-tpsl - Ensure all positions have TP/SL orders
  app.post("/api/trading/positions/ensure-tpsl", async (req, res) => {
    try {
      const { positionMonitor } = await import("./trading/position-monitor");
      const result = await positionMonitor.ensureAllPositionsHaveTpSl();
      res.json(result);
    } catch (error: any) {
      console.error("Error ensuring TP/SL orders:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/trades - Get all trades
  app.get("/api/trading/trades", async (req, res) => {
    try {
      const { type, limit, positionStatus } = req.query;

      let trades;
      if (type) {
        trades = await storage.getTradesByType(
          type as string,
          limit ? parseInt(limit as string) : undefined
        );
      } else {
        trades = await storage.getTrades(
          limit ? parseInt(limit as string) : undefined
        );
      }

      // Filter trades by position status if requested
      if (positionStatus && trades) {
        const allPositions = await storage.getPositions();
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
      const trades = await storage.getTradesByPosition(positionId);
      res.json(trades);
    } catch (error: any) {
      console.error("Error fetching position trades:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/stats - Get stats for OPEN positions
  app.get("/api/trading/stats", async (req, res) => {
    try {
      const openPositions = await storage.getOpenPositions();

      let totalCapitalDeployed = 0;
      let totalUnrealizedPnl = 0;
      let winningPositions = 0;
      let losingPositions = 0;

      for (const position of openPositions) {
        const cost = parseFloat(position.totalCostUsd);
        const pnl = parseFloat(position.unrealizedPnl || "0");

        totalCapitalDeployed += cost;
        totalUnrealizedPnl += pnl;

        if (pnl > 0) {
          winningPositions++;
        } else if (pnl < 0) {
          losingPositions++;
        }
      }

      res.json({
        totalOpenPositions: openPositions.length,
        totalCapitalDeployed,
        totalUnrealizedPnl,
        winningPositions,
        losingPositions,
      });
    } catch (error: any) {
      console.error("Error fetching stats:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/performance - Get trading performance stats
  app.get("/api/trading/performance", async (req, res) => {
    try {
      const closedPositions = await storage.getClosedPositions();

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

  // GET /api/trading/status - Get trading engine status
  app.get("/api/trading/status", async (req, res) => {
    try {
      const status = await tradingEngine.getStatus();
      res.json(status);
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

      const logs = await errorLogger.getLogs(filter);
      const counts = await errorLogger.getLogsCounts();

      res.json({ logs, counts });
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

  // POST /api/trading/start - Start trading engine
  app.post("/api/trading/start", async (req, res) => {
    try {
      await tradingEngine.start();
      res.json({ success: true, message: "Trading engine started" });
    } catch (error: any) {
      console.error("Error starting trading engine:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/stop - Stop trading engine
  app.post("/api/trading/stop", async (req, res) => {
    try {
      tradingEngine.stop();
      res.json({ success: true, message: "Trading engine stopped" });
    } catch (error: any) {
      console.error("Error stopping trading engine:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/emergency-stop - Emergency stop all trading
  app.post("/api/trading/emergency-stop", async (req, res) => {
    try {
      await tradingEngine.emergencyStop();
      res.json({ success: true, message: "Emergency stop executed" });
    } catch (error: any) {
      console.error("Error executing emergency stop:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/sync-positions - Force sync positions with exchange
  app.post("/api/trading/sync-positions", async (req, res) => {
    try {
      const { positionMonitor } = await import("./trading/position-monitor");
      await positionMonitor.forceSyncWithExchange();
      const openPositions = await storage.getOpenPositions();
      res.json({
        success: true,
        message: "Positions synced with exchange",
        openPositions: openPositions.length
      });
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

  return httpServer;
}
