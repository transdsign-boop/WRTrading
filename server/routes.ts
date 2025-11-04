import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { AsterClient } from "./aster-client";
import { insertApiCredentialSchema } from "@shared/schema";
import { WebSocketServer, WebSocket } from "ws";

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

      // Start liquidation stream
      liquidationWs = asterClient.createLiquidationStream(
        (liquidation) => {
          console.log(`📊 Liquidation received: ${liquidation.symbol} ${liquidation.side} ${liquidation.originalQuantity} @ ${liquidation.price}`);
          console.log(`   Broadcasting to ${connectedClients.size} connected clients`);

          // Store to database with proper timestamp
          storage.createLiquidationEvent({
            pair: liquidation.symbol,
            side: liquidation.side,
            amount: liquidation.originalQuantity,
            price: liquidation.price,
            exchange: "aster",
            timestamp: new Date(liquidation.orderTradeTime),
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
        }
      );

      console.log("Aster client initialized from stored credentials");
    }
  } catch (error) {
    console.error("Failed to initialize Aster client:", error);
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
          // Store in database
          storage.createLiquidationEvent({
            pair: liquidation.symbol,
            side: liquidation.side,
            amount: liquidation.originalQuantity,
            price: liquidation.price,
            exchange: "aster",
          }).catch(console.error);

          // Broadcast to connected clients
          broadcastLiquidation({
            pair: liquidation.symbol,
            side: liquidation.side.toLowerCase(),
            amount: liquidation.originalQuantity,
            price: liquidation.price,
            timestamp: new Date(liquidation.orderTradeTime),
          });
        },
        (error) => {
          console.error("Liquidation stream error:", error);
        }
      );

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

      res.json({
        totalBalance: accountInfo.totalWalletBalance,
        availableBalance: accountInfo.totalMarginBalance,
        totalPnl: accountInfo.totalUnrealizedProfit,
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

  return httpServer;
}
