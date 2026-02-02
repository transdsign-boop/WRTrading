import WebSocket from "ws";

export interface BybitLiquidationEvent {
  symbol: string;
  side: string; // "BUY" or "SELL" (normalized from Bybit's "Buy"/"Sell")
  orderType: string;
  originalQuantity: string;
  price: string;
  averagePrice: string;
  orderStatus: string;
  orderTradeTime: number;
  exchange: "bybit";
}

interface BybitLiqStreamConfig {
  /** Whether to use demo/testnet WebSocket URLs */
  demo?: boolean;
  testnet?: boolean;
}

/**
 * Bybit public liquidation WebSocket stream.
 * Subscribes to per-symbol liquidation topics since Bybit doesn't have
 * a single all-symbols liquidation stream like Aster.
 */
export class BybitLiquidationStream {
  private ws: WebSocket | null = null;
  private subscribedSymbols: Set<string> = new Set();
  private onLiquidation: ((event: BybitLiquidationEvent) => void) | null = null;
  private onError: ((error: Error) => void) | null = null;
  private reconnectAttempts = 0;
  private maxReconnectDelay = 60000;
  private isClosing = false;
  private pingInterval: NodeJS.Timeout | null = null;
  private wsUrl: string;

  constructor(config?: BybitLiqStreamConfig) {
    if (config?.demo) {
      this.wsUrl = "wss://stream-demo.bybit.com/v5/public/linear";
    } else if (config?.testnet) {
      this.wsUrl = "wss://stream-testnet.bybit.com/v5/public/linear";
    } else {
      this.wsUrl = "wss://stream.bybit.com/v5/public/linear";
    }
  }

  /**
   * Start listening for liquidation events
   */
  start(
    symbols: string[],
    onLiquidation: (event: BybitLiquidationEvent) => void,
    onError?: (error: Error) => void
  ): void {
    this.onLiquidation = onLiquidation;
    this.onError = onError || null;
    this.isClosing = false;

    for (const s of symbols) {
      this.subscribedSymbols.add(s);
    }

    this.connect();
  }

  /**
   * Subscribe to additional symbols dynamically
   */
  subscribe(symbols: string[]): void {
    const newSymbols = symbols.filter(s => !this.subscribedSymbols.has(s));
    if (newSymbols.length === 0) return;

    for (const s of newSymbols) {
      this.subscribedSymbols.add(s);
    }

    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({
        op: "subscribe",
        args: newSymbols.map(s => `liquidation.${s}`),
      }));
      console.log(`[BybitLiqStream] Subscribed to ${newSymbols.length} new symbols`);
    }
  }

  /**
   * Unsubscribe from symbols
   */
  unsubscribe(symbols: string[]): void {
    for (const s of symbols) {
      this.subscribedSymbols.delete(s);
    }

    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({
        op: "unsubscribe",
        args: symbols.map(s => `liquidation.${s}`),
      }));
    }
  }

  /**
   * Stop the stream
   */
  stop(): void {
    this.isClosing = true;
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  private connect(): void {
    if (this.isClosing) return;

    console.log(`[BybitLiqStream] Connecting to ${this.wsUrl}`);

    this.ws = new WebSocket(this.wsUrl);

    this.ws.on("open", () => {
      console.log("[BybitLiqStream] Connected");
      this.reconnectAttempts = 0;

      // Subscribe to all tracked symbols
      if (this.subscribedSymbols.size > 0) {
        const args = Array.from(this.subscribedSymbols).map(s => `liquidation.${s}`);
        this.ws!.send(JSON.stringify({ op: "subscribe", args }));
        console.log(`[BybitLiqStream] Subscribed to ${args.length} liquidation topics`);
      }

      // Setup ping keepalive every 20 seconds
      if (this.pingInterval) clearInterval(this.pingInterval);
      this.pingInterval = setInterval(() => {
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ op: "ping" }));
        }
      }, 20000);
    });

    this.ws.on("message", (data: WebSocket.Data) => {
      try {
        const msg = JSON.parse(data.toString());

        // Skip pong responses and subscription confirmations
        if (msg.op === "pong" || msg.op === "subscribe") return;

        // Process liquidation data
        if (msg.topic?.startsWith("liquidation.") && msg.data) {
          const liq = msg.data;
          const event: BybitLiquidationEvent = {
            symbol: liq.symbol,
            side: liq.side === "Buy" ? "BUY" : "SELL",
            orderType: "MARKET",
            originalQuantity: liq.size || "0",
            price: liq.price || "0",
            averagePrice: liq.price || "0",
            orderStatus: "FILLED",
            orderTradeTime: liq.updatedTime || Date.now(),
            exchange: "bybit",
          };

          if (this.onLiquidation) {
            this.onLiquidation(event);
          }
        }
      } catch (err) {
        // Ignore parse errors for non-JSON messages
      }
    });

    this.ws.on("error", (error) => {
      console.error(`[BybitLiqStream] WebSocket error: ${error.message}`);
      if (this.onError) {
        this.onError(error);
      }
    });

    this.ws.on("close", () => {
      console.log("[BybitLiqStream] WebSocket closed");
      if (this.pingInterval) {
        clearInterval(this.pingInterval);
        this.pingInterval = null;
      }

      if (!this.isClosing) {
        this.reconnect();
      }
    });
  }

  private reconnect(): void {
    this.reconnectAttempts++;
    const delay = Math.min(
      1000 * Math.pow(2, this.reconnectAttempts - 1),
      this.maxReconnectDelay
    );

    console.log(`[BybitLiqStream] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`);
    setTimeout(() => this.connect(), delay);
  }
}
