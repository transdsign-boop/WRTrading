import crypto from "crypto";
import WebSocket from "ws";

export interface AsterCredentials {
  apiKey: string;
  apiSecret: string;
}

export interface AsterAccountInfo {
  totalWalletBalance: string; // Wallet balance (without unrealized PnL) - used for position sizing
  totalUnrealizedProfit: string; // Current unrealized PnL
  totalMarginBalance: string; // Total balance including unrealized PnL
  availableBalance: string; // Available for trading (margin balance - used margin)
  assets: Array<{
    asset: string;
    walletBalance: string;
    unrealizedProfit: string;
    marginBalance: string;
    availableBalance: string;
  }>;
}

export interface AsterPosition {
  symbol: string;
  positionAmt: string;
  entryPrice: string;
  markPrice: string;
  unRealizedProfit: string;
  liquidationPrice: string;
  leverage: string;
  positionSide: string;
}

export interface AsterLiquidation {
  symbol: string;
  side: string;
  orderType: string;
  timeInForce: string;
  originalQuantity: string;
  price: string;
  averagePrice: string;
  orderStatus: string;
  lastFilledQuantity: string;
  accumulatedFillQuantity: string;
  orderTradeTime: number;
}

export class AsterClient {
  private baseUrl = "https://fapi.asterdex.com";
  private wsUrl = "wss://fstream.asterdex.com";
  private credentials: AsterCredentials;
  private timeOffset: number = 0; // Offset between server time and local time
  private lastTimeSyncAt: number = 0; // Last time we synced with server
  private syncPromise: Promise<void> | null = null; // Track ongoing sync

  // Request caching to reduce API calls
  private positionsCache: { data: AsterPosition[], timestamp: number } | null = null;
  private positionsCacheTTL = 5000; // 5 seconds cache for positions

  constructor(credentials: AsterCredentials) {
    this.credentials = credentials;
  }

  private createSignature(queryString: string): string {
    return crypto
      .createHmac("sha256", this.credentials.apiSecret)
      .update(queryString)
      .digest("hex");
  }

  /**
   * Sync server time with Aster DEX
   */
  private async syncServerTime(): Promise<void> {
    // If already syncing, wait for that to complete
    if (this.syncPromise) {
      return this.syncPromise;
    }

    this.syncPromise = (async () => {
      try {
        const before = Date.now();
        const response = await fetch(`${this.baseUrl}/fapi/v1/time`);
        const after = Date.now();

        if (!response.ok) {
          // If we get rate limited (429), don't retry - just use existing or default offset
          if (response.status === 429) {
            // Don't spam logs - rate limiting is expected with high traffic
            if (this.timeOffset !== 0) {
              // We have an existing offset, just use it
              this.lastTimeSyncAt = Date.now(); // Update timestamp to avoid immediate retry
              return;
            }
            // No offset yet - use conservative default
            console.warn(`⚠️  Rate limited on time sync. Using default offset of -2000ms`);
            this.timeOffset = -2000;
            this.lastTimeSyncAt = Date.now();
            return;
          }
          throw new Error(`Failed to get server time: ${response.status}`);
        }

        const data = await response.json();
        const serverTime = data.serverTime;
        const latency = after - before;
        const localTime = before + Math.floor(latency / 2);

        // Calculate offset and subtract 2000ms buffer to be conservative
        // This ensures we're always slightly BEHIND server time, never ahead
        // Increased from 1000ms to 2000ms to handle clock drift better
        this.timeOffset = serverTime - localTime - 2000;
        this.lastTimeSyncAt = Date.now();

        console.log(`🕐 Time synced with Aster DEX. Offset: ${this.timeOffset}ms (includes 2000ms safety buffer, latency: ${latency}ms)`);
      } catch (error: any) {
        // Only log non-429 errors
        if (!error.message?.includes("429")) {
          console.error("Failed to sync server time:", error.message);
        }
        // If no offset exists, use conservative default
        if (this.timeOffset === 0) {
          this.timeOffset = -2000;
          console.warn("Using default time offset of -2000ms");
        }
        // Update lastTimeSyncAt to avoid hammering the API
        this.lastTimeSyncAt = Date.now();
      } finally {
        this.syncPromise = null;
      }
    })();

    return this.syncPromise;
  }

  /**
   * Get synchronized timestamp
   */
  private async getSyncedTimestamp(): Promise<number> {
    // Ensure we have synced at least once (or use conservative default)
    if (this.lastTimeSyncAt === 0) {
      // Try to sync, but don't block if it fails - use default offset
      try {
        await this.syncServerTime();
      } catch (error) {
        // If initial sync fails, use conservative default (-2 seconds)
        if (this.timeOffset === 0) {
          console.warn("⚠️  Initial time sync failed, using default offset of -2000ms");
          this.timeOffset = -2000;
          this.lastTimeSyncAt = Date.now();
        }
      }
    }

    // Re-sync every 15 minutes to handle clock drift on virtual machines
    // The large recvWindow (60s) provides tolerance, but regular sync prevents drift accumulation
    const SYNC_INTERVAL = 15 * 60 * 1000; // 15 minutes
    if (Date.now() - this.lastTimeSyncAt > SYNC_INTERVAL) {
      // Don't wait for sync, just trigger it in background
      // If it fails due to rate limiting, we'll use existing offset
      this.syncServerTime().catch(() => {
        // Silent fail, use existing offset
        console.warn("⚠️  Background time sync failed, using existing offset");
      });
    }

    return Date.now() + this.timeOffset;
  }

  private async makeRequest<T>(
    endpoint: string,
    params: Record<string, any> = {},
    method: "GET" | "POST" | "PUT" | "DELETE" = "GET",
    retryCount: number = 0
  ): Promise<T> {
    const timestamp = await this.getSyncedTimestamp();
    const queryParams = {
      ...params,
      timestamp,
      recvWindow: 60000, // Large window for maximum tolerance
    };

    const queryString = new URLSearchParams(
      Object.entries(queryParams).map(([key, value]) => [key, String(value)])
    ).toString();

    const signature = this.createSignature(queryString);
    const url = `${this.baseUrl}${endpoint}?${queryString}&signature=${signature}`;

    const response = await fetch(url, {
      method,
      headers: {
        "X-MBX-APIKEY": this.credentials.apiKey,
        "Content-Type": "application/x-www-form-urlencoded",
      },
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      const errorMessage = error.msg || response.statusText;

      // Handle 418 IP ban - need to wait much longer
      if (response.status === 418) {
        const waitTime = 60000; // Wait 60 seconds for IP ban
        console.error(`🚫 IP BANNED (418) on ${endpoint}. Your IP has been auto-banned for violating rate limits. Waiting ${waitTime/1000}s...`);
        if (retryCount < 1) {
          await new Promise(resolve => setTimeout(resolve, waitTime));
          return this.makeRequest<T>(endpoint, params, method, retryCount + 1);
        } else {
          throw new Error(`IP banned (418) - Please reduce API request frequency. You are making too many requests.`);
        }
      }

      // Retry on rate limiting (429) with exponential backoff
      if (response.status === 429 && retryCount < 3) {
        const waitTime = Math.min(1000 * Math.pow(2, retryCount), 8000); // Max 8 seconds
        console.warn(`⚠️  Rate limited (429) on ${endpoint}. Retrying in ${waitTime}ms (attempt ${retryCount + 1}/3)...`);
        await new Promise(resolve => setTimeout(resolve, waitTime));
        return this.makeRequest<T>(endpoint, params, method, retryCount + 1);
      }

      // Retry on timestamp errors (includes both "recvWindow" and "ahead of" errors)
      if ((errorMessage.includes("recvWindow") || errorMessage.includes("ahead of") || errorMessage.includes("Timestamp")) && retryCount < 3) {
        console.warn(`⚠️  Timestamp error on ${endpoint}: "${errorMessage}" (attempt ${retryCount + 1}/3), re-syncing time and retrying...`);
        // Force a fresh sync
        this.lastTimeSyncAt = 0;
        await this.syncServerTime();
        // Wait a bit for the sync to settle
        await new Promise(resolve => setTimeout(resolve, 150));
        return this.makeRequest<T>(endpoint, params, method, retryCount + 1);
      }

      throw new Error(
        `Aster API error: ${response.status} - ${errorMessage}`
      );
    }

    return response.json();
  }

  async getAccountInfo(): Promise<AsterAccountInfo> {
    return this.makeRequest<AsterAccountInfo>("/fapi/v4/account");
  }

  async getBalance(): Promise<Array<{
    accountAlias: string;
    asset: string;
    balance: string;
    crossWalletBalance: string;
    availableBalance: string;
  }>> {
    return this.makeRequest("/fapi/v2/balance");
  }

  async getPositions(useCache: boolean = true): Promise<AsterPosition[]> {
    // Check cache first to reduce API calls
    if (useCache && this.positionsCache) {
      const age = Date.now() - this.positionsCache.timestamp;
      if (age < this.positionsCacheTTL) {
        return this.positionsCache.data;
      }
    }

    // Fetch fresh data
    const positions = await this.makeRequest<AsterPosition[]>("/fapi/v2/positionRisk");

    // Update cache
    this.positionsCache = {
      data: positions,
      timestamp: Date.now()
    };

    return positions;
  }

  async getHistoricalLiquidations(params?: {
    symbol?: string;
    startTime?: number;
    endTime?: number;
    limit?: number;
  }): Promise<AsterLiquidation[]> {
    try {
      const result = await this.makeRequest<AsterLiquidation[]>("/fapi/v1/forceOrders", {
        autoCloseType: "LIQUIDATION",
        limit: params?.limit || 100,
        ...params,
      });

      console.log(`getHistoricalLiquidations returned ${Array.isArray(result) ? result.length : 'non-array'} items`);
      return Array.isArray(result) ? result : [];
    } catch (error: any) {
      console.error("Error in getHistoricalLiquidations:", error.message || error);
      // Return empty array instead of throwing to prevent blocking the credential save
      return [];
    }
  }

  async setLeverage(symbol: string, leverage: number): Promise<{
    leverage: number;
    maxNotionalValue: string;
    symbol: string;
  }> {
    return this.makeRequest("/fapi/v1/leverage", { symbol, leverage }, "POST");
  }

  async setMarginType(symbol: string, marginType: "ISOLATED" | "CROSSED"): Promise<{
    code: number;
    msg: string;
  }> {
    return this.makeRequest("/fapi/v1/marginType", { symbol, marginType }, "POST");
  }

  async getPositionMode(): Promise<{ dualSidePosition: boolean }> {
    return this.makeRequest("/fapi/v1/positionSide/dual");
  }

  async setPositionMode(dualSidePosition: boolean): Promise<{
    code: number;
    msg: string;
  }> {
    return this.makeRequest("/fapi/v1/positionSide/dual", { dualSidePosition: dualSidePosition ? "true" : "false" }, "POST");
  }

  async placeOrder(params: {
    symbol: string;
    side: "BUY" | "SELL";
    type: "LIMIT" | "MARKET" | "STOP" | "STOP_MARKET" | "TAKE_PROFIT" | "TAKE_PROFIT_MARKET";
    quantity: string;
    price?: string;
    stopPrice?: string;
    timeInForce?: "GTC" | "IOC" | "FOK";
    positionSide?: "BOTH" | "LONG" | "SHORT";
    reduceOnly?: boolean;
  }): Promise<{
    orderId: number;
    symbol: string;
    status: string;
    clientOrderId: string;
    price: string;
    avgPrice: string;
    origQty: string;
    executedQty: string;
    cumQty: string;
    type: string;
    side: string;
    updateTime: number;
  }> {
    return this.makeRequest("/fapi/v1/order", params, "POST");
  }

  async getAllOrders(params: { symbol: string; orderId?: number; startTime?: number; endTime?: number; limit?: number }): Promise<any[]> {
    return this.makeRequest("/fapi/v1/allOrders", params, "GET");
  }

  async getOpenOrders(symbol: string): Promise<Array<{
    orderId: number;
    symbol: string;
    status: string;
    type: string;
    side: string;
    price: string;
    stopPrice: string;
    positionSide: string;
    origQty: string;
  }>> {
    const allOrders = await this.getAllOrders({ symbol });
    return allOrders.filter((order: any) => order.status === "NEW");
  }

  async cancelOrder(params: { symbol: string; orderId: number }): Promise<{
    clientOrderId: string;
    cumQty: string;
    executedQty: string;
    orderId: number;
    origQty: string;
    price: string;
    status: string;
    symbol: string;
    timeInForce: string;
    type: string;
  }> {
    return this.makeRequest("/fapi/v1/order", params, "DELETE");
  }

  async getCurrentPrice(symbol: string): Promise<{ price: string; symbol: string }> {
    return this.makeRequest(`/fapi/v1/ticker/price`, { symbol });
  }

  /**
   * Get historical klines/candlestick data
   * @param symbol Trading pair symbol
   * @param interval Kline interval (1m, 5m, 15m, 1h, 4h, 1d, etc.)
   * @param limit Number of candles to fetch (max 1500)
   * @param startTime Optional start time in ms
   * @param endTime Optional end time in ms
   */
  async getKlines(params: {
    symbol: string;
    interval: string;
    limit?: number;
    startTime?: number;
    endTime?: number;
  }): Promise<Array<{
    openTime: number;
    open: string;
    high: string;
    low: string;
    close: string;
    volume: string;
    closeTime: number;
    quoteVolume: string;
    trades: number;
  }>> {
    const queryParams = new URLSearchParams({
      symbol: params.symbol,
      interval: params.interval,
      limit: (params.limit || 500).toString(),
    });

    if (params.startTime) queryParams.append('startTime', params.startTime.toString());
    if (params.endTime) queryParams.append('endTime', params.endTime.toString());

    // Klines is a public endpoint, no authentication needed
    const response = await fetch(`${this.baseUrl}/fapi/v1/klines?${queryParams}`);
    if (!response.ok) {
      throw new Error(`Failed to fetch klines: ${response.status}`);
    }

    const data = await response.json();

    // Transform array format to object format
    return data.map((kline: any[]) => ({
      openTime: kline[0],
      open: kline[1],
      high: kline[2],
      low: kline[3],
      close: kline[4],
      volume: kline[5],
      closeTime: kline[6],
      quoteVolume: kline[7],
      trades: kline[8],
    }));
  }

  async getExchangeInfo(): Promise<{
    symbols: Array<{
      symbol: string;
      quantityPrecision: number;
      pricePrecision: number;
      baseAsset: string;
      quoteAsset: string;
      filters: Array<{
        filterType: string;
        minQty?: string;
        maxQty?: string;
        stepSize?: string;
        tickSize?: string;
        minPrice?: string;
        maxPrice?: string;
      }>;
    }>;
  }> {
    // Exchange info doesn't require authentication
    const response = await fetch(`${this.baseUrl}/fapi/v1/exchangeInfo`);
    if (!response.ok) {
      throw new Error(`Failed to fetch exchange info: ${response.status}`);
    }
    return response.json();
  }

  async getUserDataStreamKey(): Promise<{ listenKey: string }> {
    try {
      return await this.makeRequest("/fapi/v1/userDataStream", {}, "POST");
    } catch (error: any) {
      // If 404, this exchange doesn't support user data streams
      if (error.message?.includes("404")) {
        throw new Error("User data streams not supported by this exchange (404)");
      }
      throw error;
    }
  }

  async getLeverageBrackets(): Promise<Array<{
    symbol: string;
    brackets: Array<{
      bracket: number;
      initialLeverage: number;
      notionalCap: number;
      notionalFloor: number;
      maintMarginRatio: number;
    }>;
  }>> {
    return this.makeRequest("/fapi/v1/leverageBracket");
  }

  async keepAliveUserDataStream(listenKey: string): Promise<void> {
    await this.makeRequest("/fapi/v1/userDataStream", { listenKey }, "PUT");
  }

  async getIncomeHistory(params: { symbol?: string; incomeType?: string; startTime?: number; endTime?: number; limit?: number } = {}): Promise<Array<{
    symbol: string;
    incomeType: string;
    income: string;
    asset: string;
    time: number;
    info: string;
    tranId: string;
    tradeId: string;
  }>> {
    return this.makeRequest("/fapi/v1/income", { limit: 1000, ...params }, "GET");
  }

  async getUserTrades(params: { symbol?: string; startTime?: number; endTime?: number; fromId?: number; limit?: number } = {}): Promise<Array<{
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
  }>> {
    return this.makeRequest("/fapi/v1/userTrades", { limit: 1000, ...params }, "GET");
  }

  createLiquidationStream(
    onLiquidation: (liquidation: AsterLiquidation) => void,
    onError?: (error: Error) => void,
    onReconnect?: () => void
  ): WebSocket {
    let ws: WebSocket;
    let pingInterval: NodeJS.Timeout | null = null;
    let reconnectTimeout: NodeJS.Timeout | null = null;
    let reconnectAttempts = 0;
    let isIntentionallyClosed = false;
    const MAX_RECONNECT_DELAY = 60000; // Max 60 seconds
    const INITIAL_RECONNECT_DELAY = 1000; // Start with 1 second

    const connect = () => {
      ws = new WebSocket(`${this.wsUrl}/stream?streams=!forceOrder@arr`);

      ws.on("open", () => {
        console.log("✅ Connected to Aster DEX liquidation stream");
        reconnectAttempts = 0; // Reset reconnect attempts on successful connection

        // Clear any pending reconnection
        if (reconnectTimeout) {
          clearTimeout(reconnectTimeout);
          reconnectTimeout = null;
        }

        // Setup ping/pong keepalive
        if (pingInterval) clearInterval(pingInterval);
        pingInterval = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.ping();
          }
        }, 180000); // Ping every 3 minutes
      });

      ws.on("ping", () => {
        ws.pong();
      });

      ws.on("pong", () => {
        // Connection is alive
      });

      ws.on("message", (data: Buffer) => {
        try {
          const message = JSON.parse(data.toString());
          console.log("📨 Raw message:", JSON.stringify(message, null, 2));

          if (message.stream === "!forceOrder@arr") {
            // Validate message structure
            if (!message.data?.o) {
              console.error("Invalid liquidation message structure - missing data.o:", JSON.stringify(message));
              return;
            }

            const rawLiquidation = message.data.o;
            console.log("🔍 Parsed liquidation:", JSON.stringify(rawLiquidation, null, 2));

            // Validate all required fields are present
            if (!rawLiquidation.s || !rawLiquidation.S || !rawLiquidation.q || !rawLiquidation.p || !rawLiquidation.T) {
              console.error("Invalid liquidation data - missing required fields:", JSON.stringify(rawLiquidation));
              return;
            }

            // Map abbreviated field names to full names
            const liquidation: AsterLiquidation = {
              symbol: rawLiquidation.s,
              side: rawLiquidation.S,
              orderType: rawLiquidation.o,
              timeInForce: rawLiquidation.f,
              originalQuantity: rawLiquidation.q,
              price: rawLiquidation.p,
              averagePrice: rawLiquidation.ap,
              orderStatus: rawLiquidation.X,
              lastFilledQuantity: rawLiquidation.l,
              accumulatedFillQuantity: rawLiquidation.z,
              orderTradeTime: rawLiquidation.T,
            };

            onLiquidation(liquidation);
          }
        } catch (error) {
          console.error("Error parsing liquidation message:", error);
          onError?.(error as Error);
        }
      });

      ws.on("error", (error) => {
        console.error("❌ WebSocket error:", error.message);
        onError?.(error);
      });

      ws.on("close", (code, reason) => {
        console.log(`🔌 Disconnected from Aster DEX liquidation stream (code: ${code}, reason: ${reason || 'none'})`);

        // Clear ping interval
        if (pingInterval) {
          clearInterval(pingInterval);
          pingInterval = null;
        }

        // Only reconnect if not intentionally closed
        if (!isIntentionallyClosed) {
          const delay = Math.min(
            INITIAL_RECONNECT_DELAY * Math.pow(2, reconnectAttempts),
            MAX_RECONNECT_DELAY
          );
          reconnectAttempts++;

          console.log(`🔄 Reconnecting to liquidation stream in ${delay}ms (attempt ${reconnectAttempts})...`);

          reconnectTimeout = setTimeout(() => {
            console.log(`🔄 Attempting to reconnect to liquidation stream...`);
            onReconnect?.();
            connect();
          }, delay);
        }
      });
    };

    // Initial connection
    connect();

    // Add a method to properly close the WebSocket
    (ws as any).closeGracefully = () => {
      isIntentionallyClosed = true;
      if (pingInterval) clearInterval(pingInterval);
      if (reconnectTimeout) clearTimeout(reconnectTimeout);
      ws.close();
    };

    return ws;
  }

  createUserDataStream(
    listenKey: string,
    onAccountUpdate: (data: any) => void,
    onError?: (error: Error) => void
  ): WebSocket {
    const ws = new WebSocket(`${this.wsUrl}/ws/${listenKey}`);

    ws.on("open", () => {
      console.log("Connected to Aster DEX user data stream");
    });

    ws.on("message", (data: Buffer) => {
      try {
        const message = JSON.parse(data.toString());
        onAccountUpdate(message);
      } catch (error) {
        console.error("Error parsing user data message:", error);
        onError?.(error as Error);
      }
    });

    ws.on("error", (error) => {
      console.error("User data stream error:", error);
      onError?.(error);
    });

    ws.on("close", () => {
      console.log("Disconnected from user data stream");
    });

    return ws;
  }
}
