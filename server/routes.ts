import type { Express, Request, Response } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { BybitClient } from "./bybit-client";
import { insertApiCredentialSchema, type InsertApiCredential, positions } from "@shared/schema";
import { WebSocketServer, WebSocket } from "ws";
import { tradingEngineManager } from "./trading/trading-engine-manager";
import { BalanceSnapshotService } from "./services/balance-snapshot-service";
import { errorLogger } from "./error-logger";
import { db } from "./db";
import { eq } from "drizzle-orm";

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

function createBybitClient(credential: { apiKey: string; apiSecret: string; demo?: boolean | null; testnet?: boolean | null }) {
  return new BybitClient({
    apiKey: credential.apiKey,
    apiSecret: credential.apiSecret,
    demo: credential.demo ?? false,
    testnet: credential.testnet ?? false,
  });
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

  // ============================================================
  // PREFERENCES (in-memory key-value store)
  // ============================================================
  const preferences = new Map<string, string>();

  app.get("/api/preferences/:key", (req: Request, res: Response) => {
    const value = preferences.get(req.params.key) ?? null;
    res.json({ value });
  });

  app.put("/api/preferences/:key", (req: Request, res: Response) => {
    const { value } = req.body;
    preferences.set(req.params.key, typeof value === "string" ? value : JSON.stringify(value));
    res.json({ success: true });
  });

  // ============================================================
  // HEALTH & PING
  // ============================================================

  // Health check endpoint
  app.get("/api/health", async (req: Request, res: Response) => {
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
  app.get("/api/ping", (req: Request, res: Response) => {
    res.json({ pong: true, timestamp: new Date().toISOString() });
  });

  // ============================================================
  // CREDENTIALS CRUD
  // ============================================================

  // POST /api/credentials - Save API credentials
  app.post("/api/credentials", async (req: Request, res: Response) => {
    try {
      // Coerce decimal fields to strings (HTML number inputs may send numbers)
      const body = { ...req.body };
      for (const field of ['dailyDrawdownLimit', 'maxDrawdownLimit', 'profitTarget', 'maxRiskPerTrade', 'maxMarginPercent', 'maxNotionalMultiple']) {
        if (body[field] !== undefined && typeof body[field] !== 'string') {
          body[field] = String(body[field]);
        }
      }
      const validated = insertApiCredentialSchema.parse(body);

      // Test credentials by making a request to Bybit
      const testClient = new BybitClient({
        apiKey: validated.apiKey,
        apiSecret: validated.apiSecret,
        demo: validated.demo ?? false,
        testnet: validated.testnet ?? false,
      });

      // Try to fetch account info to validate credentials
      await testClient.getAccountInfo();

      // Save credentials to storage
      const credential = await storage.createApiCredential(validated);

      // Create default trading config (disabled by default)
      await storage.upsertTradingConfig({
        enabled: false,
      }, credential.id);

      // Initialize a new trading engine for this credential
      await tradingEngineManager.initializeEngine(credential.id);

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
  app.get("/api/credentials", async (req: Request, res: Response) => {
    try {
      const credentials = await storage.getApiCredentials();
      const sanitized = credentials.map((c) => ({
        id: c.id,
        name: c.name,
        exchange: c.exchange,
        isActive: c.isActive,
        demo: c.demo,
        testnet: c.testnet,
        challengeType: c.challengeType,
        dailyDrawdownLimit: c.dailyDrawdownLimit,
        maxDrawdownLimit: c.maxDrawdownLimit,
        profitTarget: c.profitTarget,
        maxRiskPerTrade: c.maxRiskPerTrade,
        maxMarginPercent: c.maxMarginPercent,
        maxNotionalMultiple: c.maxNotionalMultiple,
        createdAt: c.createdAt,
        apiKeyPreview: c.apiKey.substring(0, 8) + "...",
      }));
      res.json(sanitized);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // PATCH /api/credentials/:id - Update a credential
  app.patch("/api/credentials/:id", async (req: Request, res: Response) => {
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
        const testClient = createBybitClient({
          apiKey: req.body.apiKey || existing.apiKey,
          apiSecret: req.body.apiSecret || existing.apiSecret,
          demo: existing.demo,
          testnet: existing.testnet,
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
  app.delete("/api/credentials/:id", async (req: Request, res: Response) => {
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
  app.post("/api/credentials/:id/activate", async (req: Request, res: Response) => {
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
  app.put("/api/credentials/:id/initial-balance", async (req: Request, res: Response) => {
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

  // ============================================================
  // ACCOUNT
  // ============================================================

  // GET /api/account - Get account information
  app.get("/api/account", async (req: Request, res: Response) => {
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

      const bybitClient = createBybitClient(targetCredential);

      const accountInfo = await bybitClient.getAccountInfo();
      const exchangePositions = await bybitClient.getPositions();

      // getPositions() already filters out zero-size positions
      const openPositions = exchangePositions;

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
        availableBalance: accountInfo.totalAvailableBalance,
        totalPnl: accountInfo.totalUnrealisedPnl,
        initialBalance: initialBalance?.toString(),
        profitPercentage: profitPercentage,
        positions: openPositions.map((p) => ({
          symbol: p.symbol,
          side: p.side === "Buy" ? "LONG" : "SHORT",
          amount: parseFloat(p.size),
          entryPrice: p.entryPrice,
          markPrice: p.markPrice,
          pnl: p.unrealisedPnl,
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

  // ============================================================
  // TRADING CONFIGURATION
  // ============================================================

  // GET /api/trading/config - Get global trading configuration
  app.get("/api/trading/config", async (req: Request, res: Response) => {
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
  app.put("/api/trading/config", async (req: Request, res: Response) => {
    try {
      const { credentialId, ...configData } = req.body;
      const config = await storage.upsertTradingConfig(configData, credentialId);
      res.json(config);
    } catch (error: any) {
      console.error("Error updating trading config:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // PUT /api/trading/config/global - Update global settings across ALL credentials
  app.put("/api/trading/config/global", async (req: Request, res: Response) => {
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

      console.log(`Updated global settings across ${credentials.length} credentials:`, req.body);

      res.json({ success: true, credentialsUpdated: credentials.length });
    } catch (error: any) {
      console.error("Error updating global trading config:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/config/apply-global-tpsl - Apply global TP/SL to all strategies
  app.post("/api/trading/config/apply-global-tpsl", async (req: Request, res: Response) => {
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
                console.log(`Updated TP/SL for existing ${symbol} positions in account ${cred.id}`);
              } catch (error: any) {
                console.warn(`Failed to update TP/SL for ${symbol}:`, error.message);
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

  // ============================================================
  // AVAILABLE SYMBOLS
  // ============================================================

  // GET /api/trading/symbols - Get available Bybit USDT perpetual symbols
  app.get("/api/trading/symbols", async (_req: Request, res: Response) => {
    try {
      // Use the first active credential's client, or create a public-only client
      const credentials = await storage.getApiCredentials();
      const activeCred = credentials.find(c => c.isActive) || credentials[0];

      if (!activeCred) {
        return res.status(400).json({ message: "No credentials configured" });
      }

      const client = new BybitClient({
        apiKey: activeCred.apiKey,
        apiSecret: activeCred.apiSecret,
        demo: (activeCred as any).demo ?? false,
        testnet: (activeCred as any).testnet ?? false,
      });

      const info = await client.getExchangeInfo();
      // Return just symbol names, sorted alphabetically, USDT pairs only
      const symbols = info.symbols
        .filter(s => s.quoteAsset === "USDT")
        .map(s => s.symbol)
        .sort();

      res.json(symbols);
    } catch (error: any) {
      console.error("Error fetching symbols:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // ============================================================
  // TRADING STRATEGIES
  // ============================================================

  // GET /api/trading/strategies - Get all asset strategy configurations
  app.get("/api/trading/strategies", async (req: Request, res: Response) => {
    try {
      const { credentialId } = req.query;
      const strategies = await storage.getAssetStrategyConfigs(credentialId as string);
      res.json(strategies);
    } catch (error: any) {
      console.error("Error fetching strategies:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/strategies/enabled - Get enabled strategies only
  app.get("/api/trading/strategies/enabled", async (req: Request, res: Response) => {
    try {
      const strategies = await storage.getEnabledStrategyConfigs();
      res.json(strategies);
    } catch (error: any) {
      console.error("Error fetching enabled strategies:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/strategies/:symbol - Get specific asset strategy
  app.get("/api/trading/strategies/:symbol", async (req: Request, res: Response) => {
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
  app.post("/api/trading/strategies", async (req: Request, res: Response) => {
    try {
      const { credentialId, ...strategyData } = req.body;
      const symbol = strategyData.symbol.toUpperCase();

      // Cap leverage at max available if specified
      if (strategyData.leverage && credentialId) {
        try {
          const credentials = await storage.getApiCredentials();
          const targetCredential = credentials.find(c => c.id === credentialId) || credentials[0];
          if (targetCredential) {
            const client = createBybitClient(targetCredential);
            const brackets = await client.getRiskLimits();
            const symbolBracket = brackets.find(b => b.symbol === symbol);
            if (symbolBracket && symbolBracket.brackets.length > 0) {
              const maxLeverage = symbolBracket.brackets[0].initialLeverage;
              if (strategyData.leverage > maxLeverage) {
                console.log(`Capping ${symbol} leverage from ${strategyData.leverage}x to ${maxLeverage}x (max available)`);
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
        console.log(`TP/SL settings changed for ${symbol}, updating existing positions...`);

        // Get open positions for this symbol
        const openPositions = await storage.getOpenPositions(credentialId);
        const symbolPositions = openPositions.filter(p => p.symbol === symbol);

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
  app.put("/api/trading/strategies/:symbol", async (req: Request, res: Response) => {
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

  // ============================================================
  // POSITIONS
  // ============================================================

  // GET /api/trading/positions - Get positions from database
  app.get("/api/trading/positions", async (req: Request, res: Response) => {
    try {
      const { status, credentialId, limit } = req.query;

      // For open positions, ALWAYS fetch from exchange for live data
      if (status === "OPEN") {
        const dbPositions = await storage.getOpenPositions(credentialId as string);

        // Always fetch current prices from exchange - this is required for accurate data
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

        const client = createBybitClient(targetCredential);
        const exchangePositions = await client.getPositions();

        // Create a map of exchange positions by symbol+side
        const exchangeMap = new Map<string, any>();
        for (const ep of exchangePositions) {
          const size = parseFloat(ep.size);
          if (size > 0.0001) {
            const side = ep.side === "Buy" ? "LONG" : "SHORT";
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
              unrealizedPnl: exchangePos.unrealisedPnl,
            };
          })
          .filter((pos) => pos !== null); // Remove null entries

        return res.json(updatedPositions);
      } else {
        // For closed positions, get from database
        const limitNum = limit ? parseInt(limit as string) : undefined;
        const closedPositions = await storage.getClosedPositions(credentialId as string, limitNum);
        res.json(closedPositions);
      }
    } catch (error: any) {
      console.error("Error fetching positions:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/positions/:id - Get specific position with P&L
  app.get("/api/trading/positions/:id", async (req: Request, res: Response) => {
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
  app.post("/api/trading/positions/:id/close", async (req: Request, res: Response) => {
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
  app.post("/api/trading/positions/close-all", async (req: Request, res: Response) => {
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
      const closeResult = await engine.positionMonitor.manualCloseAll();

      res.json({
        success: closeResult.success,
        closedCount: closeResult.closedCount,
        errors: closeResult.errors,
        message: `Closed ${closeResult.closedCount} position(s)${closeResult.errors.length > 0 ? ` with ${closeResult.errors.length} error(s)` : ''}`
      });
    } catch (error: any) {
      console.error("Error closing all positions:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/positions/sync - Force sync database with exchange
  app.post("/api/trading/positions/sync", async (req: Request, res: Response) => {
    try {
      // TODO: Implement sync through trading engine manager
      res.status(501).json({ message: "Position sync not yet implemented" });
    } catch (error: any) {
      console.error("Error syncing positions:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/positions/ensure-tpsl - Ensure all positions have TP/SL orders
  app.post("/api/trading/positions/ensure-tpsl", async (req: Request, res: Response) => {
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
          console.log(`Forcing TP/SL update for ${symbol}...`);
          await positionMonitor.updateTpSlForSymbol(symbol);
          results.push({
            credentialId: (engine as any).credentialId,
            symbol,
            success: true
          });
        } else {
          // Force update for all positions
          console.log(`Forcing TP/SL check for all positions...`);
          const ensureResult = await positionMonitor.ensureAllPositionsHaveTpSl();
          results.push({
            credentialId: (engine as any).credentialId,
            ...ensureResult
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

  // ============================================================
  // TRADES
  // ============================================================

  // GET /api/trading/trades - Get all trades
  app.get("/api/trading/trades", async (req: Request, res: Response) => {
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
  app.get("/api/trading/trades/position/:positionId", async (req: Request, res: Response) => {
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

  // ============================================================
  // TRADING ENGINE CONTROL
  // ============================================================

  // GET /api/trading/status - Get all trading engine statuses
  app.get("/api/trading/status", async (req: Request, res: Response) => {
    try {
      const statuses = await tradingEngineManager.getStatus();
      res.json(statuses);
    } catch (error: any) {
      console.error("Error fetching trading status:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // POST /api/trading/start - Start trading engine for active credential
  app.post("/api/trading/start", async (req: Request, res: Response) => {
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
  app.post("/api/trading/stop", async (req: Request, res: Response) => {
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
  app.post("/api/trading/:credentialId/start", async (req: Request, res: Response) => {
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
  app.post("/api/trading/:credentialId/stop", async (req: Request, res: Response) => {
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
  app.post("/api/trading/sync-positions", async (req: Request, res: Response) => {
    try {
      // TODO: Implement sync through trading engine manager
      res.status(501).json({ message: "Position sync not yet implemented" });
    } catch (error: any) {
      console.error("Error syncing positions:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // ============================================================
  // ERROR LOGS
  // ============================================================

  // GET /api/trading/error-logs - Get error logs
  app.get("/api/trading/error-logs", async (req: Request, res: Response) => {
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
  app.post("/api/trading/error-logs/clear", async (req: Request, res: Response) => {
    try {
      await errorLogger.clearLogs();
      res.json({ success: true, message: "Error logs cleared" });
    } catch (error: any) {
      console.error("Error clearing error logs:", error);
      res.status(500).json({ message: error.message });
    }
  });

  // ============================================================
  // STATS & PNL
  // ============================================================

  // GET /api/trading/stats - Get stats for OPEN positions
  app.get("/api/trading/stats", async (req: Request, res: Response) => {
    try {
      const { credentialId } = req.query;
      const openPositions = await storage.getOpenPositions(credentialId as string);

      // Filter out stale positions by checking against exchange and get account data
      let actualOpenPositions = openPositions;
      let marginInUse = 0;
      let totalNotionalExposure = 0;

      try {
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

          const client = createBybitClient(targetCredential);
          const [exchangePositions, accountInfo] = await Promise.all([
            client.getPositions(),
            client.getAccountInfo()
          ]);

          // Calculate actual margin in use from account
          const totalBalance = parseFloat(accountInfo.totalMarginBalance);
          const availableBalance = parseFloat(accountInfo.totalAvailableBalance);
          marginInUse = totalBalance - availableBalance;

          // Calculate total notional exposure
          for (const ep of exchangePositions) {
            const size = parseFloat(ep.size);
            const markPrice = parseFloat(ep.markPrice);
            if (size > 0.0001) {
              totalNotionalExposure += size * markPrice;
            }
          }

          // Create a map of exchange positions
          const exchangeMap = new Map<string, any>();
          for (const ep of exchangePositions) {
            const size = parseFloat(ep.size);
            if (size > 0.0001) {
              const side = ep.side === "Buy" ? "LONG" : "SHORT";
              const key = `${ep.symbol}-${side}`;
              exchangeMap.set(key, {
                ...ep,
                unrealizedPnl: ep.unrealisedPnl,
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
        for (const position of openPositions) {
          if (!position?.totalCostUsd) continue;
          const cost = parseFloat(position.totalCostUsd);
          const leverage = position.leverage || 1;
          if (!isNaN(cost)) {
            marginInUse += cost;
            totalNotionalExposure += cost * leverage;
          }
        }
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
  app.get("/api/trading/pnl-history", async (req: Request, res: Response) => {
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
          const bybitClient = createBybitClient(credential);
          const accountInfo = await bybitClient.getAccountInfo();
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
          const bybitClient = createBybitClient(credential);
          const accountInfo = await bybitClient.getAccountInfo();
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

  // ============================================================
  // CLIENT ERROR LOGGING
  // ============================================================

  // POST /api/client-error - Log client-side errors
  app.post("/api/client-error", async (req: Request, res: Response) => {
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

  // ============================================================
  // PERFORMANCE
  // ============================================================

  // GET /api/performance/credentials - Get performance snapshot for all credentials
  app.get("/api/performance/credentials", async (req: Request, res: Response) => {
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
        const credPositions = await storage.getPositions(credential.id, false);
        const trades = await storage.getTrades(undefined, credential.id);

        let startDate = credential.createdAt;
        if (credPositions.length > 0) {
          const oldestPosition = credPositions.reduce((oldest, pos) =>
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

  // ============================================================
  // COMPLIANCE (HyroTrader drawdown monitoring)
  // ============================================================

  // GET /api/trading/compliance - Current drawdown status
  app.get("/api/trading/compliance", async (req: Request, res: Response) => {
    try {
      const credentialId = req.query.credentialId as string;
      const credential = credentialId
        ? await storage.getApiCredential(credentialId)
        : (await storage.getApiCredentials()).find(c => c.isActive);

      if (!credential) {
        return res.json({
          status: "no_credential",
          dailyDrawdownPercent: 0, maxDrawdownPercent: 0,
          dailyDrawdownLimit: 5, maxDrawdownLimit: 10,
          currentEquity: 0, startOfDayEquity: 0, peakEquity: 0,
          marginUsedPercent: 0, notionalMultiple: 0,
          isWarning: false, isCritical: false,
        });
      }

      const client = createBybitClient(credential);
      const { HyroRiskGuard } = await import("./trading/hyro-risk-guard");
      const guard = new HyroRiskGuard(client, storage as any, credential.id);
      const complianceStatus = await guard.checkDrawdownStatus();
      res.json(complianceStatus);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // GET /api/trading/compliance/history - Daily equity snapshots
  app.get("/api/trading/compliance/history", async (req: Request, res: Response) => {
    try {
      const credentialId = req.query.credentialId as string;
      const days = parseInt(req.query.days as string) || 30;
      const credential = credentialId
        ? await storage.getApiCredential(credentialId)
        : (await storage.getApiCredentials()).find(c => c.isActive);

      if (!credential) {
        return res.json([]);
      }

      const snapshots = await storage.getDailyEquitySnapshots(credential.id, days);
      res.json(snapshots);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  return httpServer;
}
