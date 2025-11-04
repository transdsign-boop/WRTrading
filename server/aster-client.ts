import crypto from "crypto";
import WebSocket from "ws";

export interface AsterCredentials {
  apiKey: string;
  apiSecret: string;
}

export interface AsterAccountInfo {
  totalWalletBalance: string;
  totalUnrealizedProfit: string;
  totalMarginBalance: string;
  availableBalance: string;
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

  constructor(credentials: AsterCredentials) {
    this.credentials = credentials;
  }

  private createSignature(queryString: string): string {
    return crypto
      .createHmac("sha256", this.credentials.apiSecret)
      .update(queryString)
      .digest("hex");
  }

  private async makeRequest<T>(
    endpoint: string,
    params: Record<string, any> = {},
    method: "GET" | "POST" | "PUT" | "DELETE" = "GET"
  ): Promise<T> {
    const timestamp = Date.now();
    const queryParams = {
      ...params,
      timestamp,
      recvWindow: 5000,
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
      throw new Error(
        `Aster API error: ${response.status} - ${error.msg || response.statusText}`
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

  async getPositions(): Promise<AsterPosition[]> {
    return this.makeRequest<AsterPosition[]>("/fapi/v2/positionRisk");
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

  async getUserDataStreamKey(): Promise<{ listenKey: string }> {
    return this.makeRequest("/fapi/v1/userDataStream", {}, "POST");
  }

  async keepAliveUserDataStream(listenKey: string): Promise<void> {
    await this.makeRequest("/fapi/v1/userDataStream", { listenKey }, "PUT");
  }

  createLiquidationStream(
    onLiquidation: (liquidation: AsterLiquidation) => void,
    onError?: (error: Error) => void
  ): WebSocket {
    const ws = new WebSocket(`${this.wsUrl}/stream?streams=!forceOrder@arr`);

    ws.on("open", () => {
      console.log("Connected to Aster DEX liquidation stream");
    });

    ws.on("message", (data: Buffer) => {
      try {
        const message = JSON.parse(data.toString());
        console.log("📨 Raw message:", JSON.stringify(message, null, 2));

        if (message.stream === "!forceOrder@arr") {
          const rawLiquidation = message.data.o;
          console.log("🔍 Parsed liquidation:", JSON.stringify(rawLiquidation, null, 2));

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
      console.error("WebSocket error:", error);
      onError?.(error);
    });

    ws.on("close", () => {
      console.log("Disconnected from Aster DEX liquidation stream");
    });

    // Keep connection alive with ping/pong
    const pingInterval = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      } else {
        clearInterval(pingInterval);
      }
    }, 180000); // 3 minutes (server pings every 5 mins, we respond)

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
