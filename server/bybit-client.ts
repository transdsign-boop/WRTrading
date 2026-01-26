import crypto from "crypto";

export interface BybitCredentials {
  apiKey: string;
  apiSecret: string;
  testnet?: boolean;
  demo?: boolean;
}

export interface BybitAccountInfo {
  totalWalletBalance: string;
  totalAvailableBalance: string;
  totalMarginBalance: string;
  totalUnrealisedPnl: string;
}

export interface BybitPosition {
  symbol: string;
  side: string; // "Buy" or "Sell"
  size: string;
  avgPrice: string; // Average entry price from Bybit API
  entryPrice: string; // Mapped from avgPrice for convenience
  markPrice: string;
  unrealisedPnl: string;
  leverage: string;
  positionIdx: number; // 0=one-way, 1=hedge-buy, 2=hedge-sell
  takeProfit: string;
  stopLoss: string;
}

export interface BybitOrderResult {
  orderId: string;
  orderLinkId: string;
  symbol: string;
  side: string;
  orderType: string;
  price: string;
  qty: string;
  avgPrice: string;
  cumExecQty: string;
  cumExecValue: string;
  orderStatus: string;
}

export interface BybitTickerPrice {
  symbol: string;
  lastPrice: string;
  indexPrice: string;
  markPrice: string;
}

export class BybitClient {
  private baseUrl: string;
  private credentials: BybitCredentials;
  private recvWindow = 5000;

  // Cache the working account type to avoid trying all 3 every time
  private static cachedAccountType: "UNIFIED" | "CONTRACT" | "SPOT" | null = null;

  // Time offset between local time and Bybit server time (in milliseconds)
  // Keyed by base URL to handle different servers (demo, testnet, mainnet)
  private static serverTimeOffsets: Map<string, number> = new Map();
  private static lastTimeSyncAt: Map<string, number> = new Map();
  private static timeSyncInProgress: Map<string, Promise<void>> = new Map();

  constructor(credentials: BybitCredentials) {
    // Trim whitespace from credentials to avoid auth issues
    this.credentials = {
      apiKey: credentials.apiKey.trim(),
      apiSecret: credentials.apiSecret.trim(),
      testnet: credentials.testnet,
      demo: credentials.demo,
    };
    // Priority: demo > testnet > mainnet
    if (credentials.demo) {
      this.baseUrl = "https://api-demo.bybit.com";
    } else if (credentials.testnet) {
      this.baseUrl = "https://api-testnet.bybit.com";
    } else {
      this.baseUrl = "https://api.bybit.com";
    }
    console.log(`[Bybit] Using URL: ${this.baseUrl}`);
  }

  /**
   * Sync local time with Bybit server time to avoid timestamp errors
   * Re-syncs every 5 minutes to handle clock drift
   * Uses per-URL offsets since demo/testnet/mainnet may have different times
   */
  private async syncServerTime(force: boolean = false): Promise<void> {
    const SYNC_INTERVAL = 5 * 60 * 1000; // 5 minutes
    const now = Date.now();
    const lastSync = BybitClient.lastTimeSyncAt.get(this.baseUrl) || 0;

    // If we synced recently and not forcing, no need to sync again
    if (!force && now - lastSync < SYNC_INTERVAL) {
      return;
    }

    // If sync is already in progress for this URL, wait for it
    const existingSync = BybitClient.timeSyncInProgress.get(this.baseUrl);
    if (existingSync) {
      await existingSync;
      return;
    }

    // Start the sync
    const syncPromise = (async () => {
      try {
        const localTimeBefore = Date.now();
        const response = await fetch(`${this.baseUrl}/v5/market/time`);
        const localTimeAfter = Date.now();

        if (!response.ok) {
          console.warn(`[Bybit] Failed to sync server time: HTTP ${response.status}`);
          return;
        }

        const data = await response.json();
        if (data.retCode === 0 && data.result?.timeSecond) {
          const serverTime = parseInt(data.result.timeSecond) * 1000; // Convert to ms
          // Use the midpoint of our request to estimate when the server timestamp was taken
          const localTimeMidpoint = Math.floor((localTimeBefore + localTimeAfter) / 2);
          const offset = serverTime - localTimeMidpoint;
          BybitClient.serverTimeOffsets.set(this.baseUrl, offset);
          BybitClient.lastTimeSyncAt.set(this.baseUrl, now);
          console.log(`[Bybit] Time synced with ${this.baseUrl}. Offset: ${offset}ms`);
        }
      } catch (error: any) {
        console.warn(`[Bybit] Failed to sync server time: ${error.message}`);
      } finally {
        BybitClient.timeSyncInProgress.delete(this.baseUrl);
      }
    })();

    BybitClient.timeSyncInProgress.set(this.baseUrl, syncPromise);
    await syncPromise;
  }

  /**
   * Get the current timestamp adjusted for Bybit server time
   */
  private getAdjustedTimestamp(): string {
    const offset = BybitClient.serverTimeOffsets.get(this.baseUrl) || 0;
    return (Date.now() + offset).toString();
  }

  /**
   * Force an immediate time sync - useful before critical operations
   */
  async forceTimeSync(): Promise<void> {
    await this.syncServerTime(true);
  }

  private createSignature(timestamp: string, params: string): string {
    const signString = timestamp + this.credentials.apiKey + this.recvWindow + params;
    const signature = crypto
      .createHmac("sha256", this.credentials.apiSecret)
      .update(signString)
      .digest("hex");
    console.log(`[Bybit] Sign string components: timestamp=${timestamp}, apiKey=${this.credentials.apiKey.substring(0,8)}..., recvWindow=${this.recvWindow}, params=${params}`);
    console.log(`[Bybit] Full sign string length: ${signString.length}, signature: ${signature}`);
    return signature;
  }

  private async makeRequest<T>(
    endpoint: string,
    method: "GET" | "POST" = "GET",
    params: Record<string, any> = {},
    authenticated: boolean = true
  ): Promise<T> {
    // Sync time with Bybit server before making authenticated requests
    if (authenticated) {
      await this.syncServerTime();
    }

    const timestamp = this.getAdjustedTimestamp();
    let url = `${this.baseUrl}${endpoint}`;
    let body: string | undefined;

    const headers: Record<string, string> = {};

    // Only set Content-Type for POST requests
    if (method === "POST") {
      headers["Content-Type"] = "application/json; charset=utf-8";
    }

    if (authenticated) {
      headers["X-BAPI-API-KEY"] = this.credentials.apiKey;
      headers["X-BAPI-TIMESTAMP"] = timestamp;
      headers["X-BAPI-RECV-WINDOW"] = this.recvWindow.toString();
      headers["X-BAPI-SIGN-TYPE"] = "2";

      if (method === "GET") {
        const queryString = new URLSearchParams(
          Object.entries(params).map(([k, v]) => [k, String(v)])
        ).toString();
        headers["X-BAPI-SIGN"] = this.createSignature(timestamp, queryString);
        if (queryString) {
          url += `?${queryString}`;
        }
      } else {
        body = JSON.stringify(params);
        headers["X-BAPI-SIGN"] = this.createSignature(timestamp, body);
      }
    } else {
      if (method === "GET" && Object.keys(params).length > 0) {
        const queryString = new URLSearchParams(
          Object.entries(params).map(([k, v]) => [k, String(v)])
        ).toString();
        url += `?${queryString}`;
      }
    }

    console.log(`[Bybit] Making ${method} request to: ${url}`);
    console.log(`[Bybit] API Key: ${this.credentials.apiKey.substring(0, 8)}...`);
    if (body) {
      console.log(`[Bybit] Body: ${body}`);
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body,
      });
    } catch (fetchError: any) {
      console.error(`[Bybit] Fetch error: ${fetchError.message}`);
      console.error(`[Bybit] URL was: ${url}`);
      throw new Error(`Network error connecting to Bybit (${this.baseUrl}): ${fetchError.message}`);
    }

    // Read response text first
    const text = await response.text();
    console.log(`[Bybit] Response status: ${response.status}, body: ${text.substring(0, 500)}`);

    // Handle empty response bodies (Bybit returns these for auth errors)
    if (!text || text.trim() === '') {
      // Check if it's an auth error from the status
      if (response.status === 401) {
        throw new Error(`Bybit authentication failed: ${response.statusText || 'Invalid API key or secret'}`);
      }
      if (response.status === 403) {
        throw new Error(`Bybit access denied: ${response.statusText || 'API key lacks required permissions'}`);
      }
      throw new Error(`Empty response from Bybit API (status: ${response.status} ${response.statusText})`);
    }

    let data: any;
    try {
      data = JSON.parse(text);
    } catch (parseError: any) {
      // Check if we got an HTML error page (usually from a firewall/proxy block)
      if (text.includes('<!DOCTYPE') || text.includes('<HTML') || text.includes('<html')) {
        // Extract title if possible
        const titleMatch = text.match(/<TITLE>([^<]+)<\/TITLE>/i);
        const title = titleMatch ? titleMatch[1] : 'Unknown';

        if (this.baseUrl.includes('api-demo')) {
          throw new Error(`Bybit Demo API is blocked by network. The deployed environment may not allow access to api-demo.bybit.com. Consider using Bybit Testnet instead, or run the app locally. (Error: ${title})`);
        } else {
          throw new Error(`Bybit API blocked by network/firewall. Received HTML error page instead of JSON. (Error: ${title})`);
        }
      }
      throw new Error(`Failed to parse Bybit response: ${parseError.message}. Raw: ${text.substring(0, 200)}`);
    }

    if (data.retCode !== 0) {
      console.error(`[Bybit] API Error - Code: ${data.retCode}, Message: ${data.retMsg}`);
      console.error(`[Bybit] Full response: ${JSON.stringify(data)}`);

      // Provide helpful error messages for common issues
      let errorMsg = `${data.retMsg} (code: ${data.retCode})`;
      if (data.retCode === 10003) {
        errorMsg = "Invalid API key. Make sure you created the API key while in Demo Trading mode on bybit.com";
      } else if (data.retCode === 10004) {
        errorMsg = "Invalid signature. Check that your API secret is correct.";
      } else if (data.retCode === 10005) {
        errorMsg = "Permission denied. Make sure your API key has the required permissions.";
      }
      throw new Error(errorMsg);
    }

    return data.result as T;
  }

  /**
   * Helper to fetch account info for a specific account type
   */
  private async tryGetAccountInfo(accountType: "UNIFIED" | "CONTRACT" | "SPOT"): Promise<BybitAccountInfo | null> {
    try {
      const result = await this.makeRequest<{ list: Array<{ totalWalletBalance: string; totalAvailableBalance: string; totalMarginBalance: string; totalPerpUPL: string; coin: Array<any> }> }>(
        "/v5/account/wallet-balance",
        "GET",
        { accountType }
      );

      const account = result.list?.[0];
      if (account && (account.totalWalletBalance || account.totalMarginBalance)) {
        return {
          totalWalletBalance: account.totalWalletBalance || "0",
          totalAvailableBalance: account.totalAvailableBalance || "0",
          totalMarginBalance: account.totalMarginBalance || "0",
          totalUnrealisedPnl: account.totalPerpUPL || "0",
        };
      }
      return null;
    } catch (error: any) {
      // Re-throw auth errors immediately
      if (error.message.includes("authentication failed") ||
          error.message.includes("access denied") ||
          error.message.includes("Invalid API")) {
        throw error;
      }
      return null;
    }
  }

  /**
   * Test connection and get account info
   * Uses cached account type for faster subsequent calls
   */
  async getAccountInfo(): Promise<BybitAccountInfo> {
    // If we have a cached account type, try it first
    if (BybitClient.cachedAccountType) {
      const result = await this.tryGetAccountInfo(BybitClient.cachedAccountType);
      if (result) return result;
      // Cache miss - reset and try all types
      BybitClient.cachedAccountType = null;
    }

    // Try each account type in order
    const accountTypes: Array<"UNIFIED" | "CONTRACT" | "SPOT"> = ["UNIFIED", "CONTRACT", "SPOT"];

    for (const accountType of accountTypes) {
      const result = await this.tryGetAccountInfo(accountType);
      if (result) {
        // Cache the working account type
        BybitClient.cachedAccountType = accountType;
        console.log(`[Bybit] Cached account type: ${accountType}`);
        return result;
      }
    }

    throw new Error("No account data returned from Bybit. Please ensure your API key has the correct permissions and your account has funds.");
  }

  /**
   * Get current positions
   */
  async getPositions(symbol?: string): Promise<BybitPosition[]> {
    const params: Record<string, any> = {
      category: "linear",
      settleCoin: "USDT",
    };
    if (symbol) {
      params.symbol = symbol;
    }

    const result = await this.makeRequest<{ list: BybitPosition[] }>(
      "/v5/position/list",
      "GET",
      params
    );

    // Filter out positions with size 0 and map avgPrice to entryPrice
    return result.list
      .filter(p => parseFloat(p.size) > 0)
      .map(p => ({
        ...p,
        entryPrice: p.avgPrice || p.entryPrice, // Bybit returns avgPrice, map to entryPrice
      }));
  }

  /**
   * Get current price for a symbol
   */
  async getCurrentPrice(symbol: string): Promise<BybitTickerPrice> {
    const result = await this.makeRequest<{ list: BybitTickerPrice[] }>(
      "/v5/market/tickers",
      "GET",
      { category: "linear", symbol },
      false
    );

    if (!result.list[0]) {
      throw new Error(`No price data for ${symbol}`);
    }

    return result.list[0];
  }

  /**
   * Set leverage for a symbol
   */
  async setLeverage(symbol: string, leverage: number): Promise<void> {
    try {
      await this.makeRequest(
        "/v5/position/set-leverage",
        "POST",
        {
          category: "linear",
          symbol,
          buyLeverage: leverage.toString(),
          sellLeverage: leverage.toString(),
        }
      );
      console.log(`[Bybit] Set leverage for ${symbol} to ${leverage}x`);
    } catch (error: any) {
      // "leverage not modified" is not an error
      if (error.message?.includes("110043") || error.message?.includes("not modified")) {
        console.log(`[Bybit] Leverage for ${symbol} already at ${leverage}x`);
        return;
      }
      throw error;
    }
  }

  /**
   * Set margin type (isolated or cross)
   */
  async setMarginType(symbol: string, marginType: "ISOLATED" | "CROSS"): Promise<void> {
    const tradeMode = marginType === "ISOLATED" ? 1 : 0;
    try {
      await this.makeRequest(
        "/v5/position/switch-isolated",
        "POST",
        {
          category: "linear",
          symbol,
          tradeMode,
          buyLeverage: "10", // Required by API
          sellLeverage: "10",
        }
      );
      console.log(`[Bybit] Set margin type for ${symbol} to ${marginType}`);
    } catch (error: any) {
      // "margin mode is not modified" is not an error
      if (error.message?.includes("110026") || error.message?.includes("not modified")) {
        console.log(`[Bybit] Margin type for ${symbol} already ${marginType}`);
        return;
      }
      throw error;
    }
  }

  /**
   * Place an order
   */
  async placeOrder(params: {
    symbol: string;
    side: "Buy" | "Sell";
    orderType: "Market" | "Limit";
    qty: string;
    price?: string;
    positionIdx?: number; // 0=one-way, 1=hedge-buy, 2=hedge-sell
    reduceOnly?: boolean;
    takeProfit?: string;
    stopLoss?: string;
    tpTriggerBy?: "LastPrice" | "MarkPrice" | "IndexPrice";
    slTriggerBy?: "LastPrice" | "MarkPrice" | "IndexPrice";
  }): Promise<BybitOrderResult> {
    const orderParams: Record<string, any> = {
      category: "linear",
      symbol: params.symbol,
      side: params.side,
      orderType: params.orderType,
      qty: params.qty,
      positionIdx: params.positionIdx ?? 0,
      timeInForce: params.orderType === "Market" ? "IOC" : "GTC",
    };

    if (params.price) {
      orderParams.price = params.price;
    }
    if (params.reduceOnly) {
      orderParams.reduceOnly = true;
    }
    if (params.takeProfit) {
      orderParams.takeProfit = params.takeProfit;
      orderParams.tpTriggerBy = params.tpTriggerBy || "LastPrice";
    }
    if (params.stopLoss) {
      orderParams.stopLoss = params.stopLoss;
      orderParams.slTriggerBy = params.slTriggerBy || "LastPrice";
    }

    const result = await this.makeRequest<BybitOrderResult>(
      "/v5/order/create",
      "POST",
      orderParams
    );

    console.log(`[Bybit] Order placed: ${params.side} ${params.qty} ${params.symbol} @ ${params.orderType}`);
    return result;
  }

  /**
   * Place a take profit / stop loss order for an existing position
   */
  async setTradingStop(params: {
    symbol: string;
    positionIdx?: number;
    takeProfit?: string;
    stopLoss?: string;
    tpTriggerBy?: "LastPrice" | "MarkPrice" | "IndexPrice";
    slTriggerBy?: "LastPrice" | "MarkPrice" | "IndexPrice";
    tpSize?: string;
    slSize?: string;
  }): Promise<void> {
    const stopParams: Record<string, any> = {
      category: "linear",
      symbol: params.symbol,
      positionIdx: params.positionIdx ?? 0,
    };

    if (params.takeProfit) {
      stopParams.takeProfit = params.takeProfit;
      stopParams.tpTriggerBy = params.tpTriggerBy || "LastPrice";
      if (params.tpSize) {
        stopParams.tpSize = params.tpSize;
      }
    }
    if (params.stopLoss) {
      stopParams.stopLoss = params.stopLoss;
      stopParams.slTriggerBy = params.slTriggerBy || "LastPrice";
      if (params.slSize) {
        stopParams.slSize = params.slSize;
      }
    }

    await this.makeRequest(
      "/v5/position/trading-stop",
      "POST",
      stopParams
    );

    console.log(`[Bybit] Set TP/SL for ${params.symbol}: TP=${params.takeProfit}, SL=${params.stopLoss}`);
  }

  /**
   * Get open orders
   */
  async getOpenOrders(symbol?: string): Promise<BybitOrderResult[]> {
    const params: Record<string, any> = {
      category: "linear",
    };
    if (symbol) {
      params.symbol = symbol;
    }

    const result = await this.makeRequest<{ list: BybitOrderResult[] }>(
      "/v5/order/realtime",
      "GET",
      params
    );

    return result.list;
  }

  /**
   * Cancel an order
   */
  async cancelOrder(symbol: string, orderId: string): Promise<void> {
    await this.makeRequest(
      "/v5/order/cancel",
      "POST",
      {
        category: "linear",
        symbol,
        orderId,
      }
    );
    console.log(`[Bybit] Cancelled order ${orderId} for ${symbol}`);
  }

  /**
   * Cancel all orders for a symbol
   */
  async cancelAllOrders(symbol: string): Promise<void> {
    await this.makeRequest(
      "/v5/order/cancel-all",
      "POST",
      {
        category: "linear",
        symbol,
      }
    );
    console.log(`[Bybit] Cancelled all orders for ${symbol}`);
  }

  /**
   * Close a position by placing a market order in the opposite direction
   */
  async closePosition(symbol: string, side: "LONG" | "SHORT", size: string): Promise<BybitOrderResult> {
    // To close a LONG position, we SELL. To close a SHORT position, we BUY.
    const closeSide = side === "LONG" ? "Sell" : "Buy";

    // For hedge mode, need to specify positionIdx
    // 1 = Buy side (LONG), 2 = Sell side (SHORT)
    const positionIdx = side === "LONG" ? 1 : 2;

    return this.placeOrder({
      symbol,
      side: closeSide,
      orderType: "Market",
      qty: size,
      positionIdx,
      reduceOnly: true,
    });
  }

  /**
   * Get order history
   */
  async getOrderHistory(params: {
    symbol?: string;
    orderId?: string;
    limit?: number;
  }): Promise<BybitOrderResult[]> {
    const queryParams: Record<string, any> = {
      category: "linear",
    };
    if (params.symbol) queryParams.symbol = params.symbol;
    if (params.orderId) queryParams.orderId = params.orderId;
    if (params.limit) queryParams.limit = params.limit;

    const result = await this.makeRequest<{ list: BybitOrderResult[] }>(
      "/v5/order/history",
      "GET",
      queryParams
    );

    return result.list;
  }

  /**
   * Get exchange info for symbol precision
   */
  async getInstrumentInfo(symbol: string): Promise<{
    symbol: string;
    baseCoin: string;
    quoteCoin: string;
    minOrderQty: string;
    maxOrderQty: string;
    qtyStep: string;
    minPrice: string;
    maxPrice: string;
    tickSize: string;
  }> {
    const result = await this.makeRequest<{ list: Array<any> }>(
      "/v5/market/instruments-info",
      "GET",
      { category: "linear", symbol },
      false
    );

    const info = result.list[0];
    if (!info) {
      throw new Error(`No instrument info for ${symbol}`);
    }

    return {
      symbol: info.symbol,
      baseCoin: info.baseCoin,
      quoteCoin: info.quoteCoin,
      minOrderQty: info.lotSizeFilter.minOrderQty,
      maxOrderQty: info.lotSizeFilter.maxOrderQty,
      qtyStep: info.lotSizeFilter.qtyStep,
      minPrice: info.priceFilter.minPrice,
      maxPrice: info.priceFilter.maxPrice,
      tickSize: info.priceFilter.tickSize,
    };
  }

  /**
   * Set position mode (one-way or hedge)
   */
  async setPositionMode(hedgeMode: boolean): Promise<void> {
    const mode = hedgeMode ? 3 : 0; // 0=one-way, 3=hedge
    try {
      await this.makeRequest(
        "/v5/position/switch-mode",
        "POST",
        {
          category: "linear",
          mode,
        }
      );
      console.log(`[Bybit] Set position mode to ${hedgeMode ? "hedge" : "one-way"}`);
    } catch (error: any) {
      // Mode already set is not an error
      if (error.message?.includes("110025") || error.message?.includes("position mode")) {
        console.log(`[Bybit] Position mode already set to ${hedgeMode ? "hedge" : "one-way"}`);
        return;
      }
      throw error;
    }
  }
}
