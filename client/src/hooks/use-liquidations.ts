import { useState, useEffect } from "react";

export interface Liquidation {
  id?: string;
  pair: string;
  side: string;
  amount: string;
  price: string;
  sizeUsd?: string;
  percentile?: number;
  isTrackedAsset?: boolean;
  isActionable?: boolean;
  timestamp: Date;
}

export function useLiquidations() {
  const [liquidations, setLiquidations] = useState<Liquidation[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Fetch historical liquidations first (last 500 from database)
    setIsLoading(true);
    fetch("/api/liquidations?limit=500")
      .then((res) => res.json())
      .then((data) => {
        const historicalLiquidations = data.map((l: any) => ({
          ...l,
          timestamp: new Date(l.timestamp),
        }));
        // Keep last 500 in memory for percentile calculations
        setLiquidations(historicalLiquidations);
        console.log(`Loaded ${historicalLiquidations.length} historical liquidations from database`);
        setIsLoading(false);
      })
      .catch((err) => {
        console.error("Failed to fetch historical liquidations:", err);
        setIsLoading(false);
      });

    // Connect to WebSocket for real-time updates
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    const ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      console.log("Connected to liquidation stream");
      setIsConnected(true);
      setError(null);
    };

    ws.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);

        if (message.type === "liquidation") {
          const timestamp = new Date(message.data.timestamp);

          // Create a unique identifier based on liquidation data
          const uniqueId = `${message.data.pair}-${message.data.side}-${message.data.amount}-${message.data.price}-${timestamp.getTime()}`;

          const newLiquidation: Liquidation = {
            id: uniqueId,
            pair: message.data.pair,
            side: message.data.side,
            amount: message.data.amount,
            price: message.data.price,
            sizeUsd: message.data.sizeUsd,
            percentile: message.data.percentile,
            isTrackedAsset: message.data.isTrackedAsset,
            isActionable: message.data.isActionable,
            timestamp: timestamp,
          };

          console.log(`📡 Liquidation received: ${newLiquidation.pair} - Actionable: ${newLiquidation.isActionable}`);

          // Deduplicate: only add if not already present
          setLiquidations((prev) => {
            const exists = prev.some(liq => liq.id === uniqueId);
            if (exists) {
              console.log(`⚠️ Duplicate liquidation filtered: ${uniqueId}`);
              return prev;
            }
            // Keep up to 500 recent liquidations
            return [newLiquidation, ...prev].slice(0, 500);
          });
        }
      } catch (err) {
        console.error("Error parsing WebSocket message:", err);
      }
    };

    ws.onerror = (event) => {
      console.error("WebSocket error:", event);
      setError("Connection error");
      setIsConnected(false);
    };

    ws.onclose = () => {
      console.log("Disconnected from liquidation stream");
      setIsConnected(false);
    };

    return () => {
      ws.close();
    };
  }, []);

  return { liquidations, isConnected, isLoading, error };
}
