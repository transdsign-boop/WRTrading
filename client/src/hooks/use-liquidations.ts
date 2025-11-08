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
    // Fetch historical liquidations first (last 5000 from database to match backend percentile calculation)
    setIsLoading(true);
    fetch("/api/liquidations?limit=5000")
      .then((res) => res.json())
      .then((data) => {
        const historicalLiquidations = data.map((l: any) => ({
          ...l,
          timestamp: new Date(l.timestamp),
        }));
        // Keep all 5000 in memory for accurate percentile calculations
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
          const newLiquidation: Liquidation = {
            id: `${Date.now()}-${Math.random()}`,
            pair: message.data.pair,
            side: message.data.side,
            amount: message.data.amount,
            price: message.data.price,
            sizeUsd: message.data.sizeUsd,
            percentile: message.data.percentile,
            isTrackedAsset: message.data.isTrackedAsset,
            isActionable: message.data.isActionable,
            timestamp: new Date(message.data.timestamp),
          };

          console.log(`📡 Liquidation received: ${newLiquidation.pair} - Actionable: ${newLiquidation.isActionable}`);
          // Keep up to 5000 for accurate percentile calculations (matching backend)
          setLiquidations((prev) => [newLiquidation, ...prev].slice(0, 5000));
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
