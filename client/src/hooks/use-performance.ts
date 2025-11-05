import { useQuery } from "@tanstack/react-query";

export interface TradingPerformance {
  totalTrades: number;
  totalWins: number;
  totalLosses: number;
  winRate: number;
  totalProfit: number;
  totalLoss: number;
  totalRealizedPnl: number;
  avgWin: number;
  avgLoss: number;
  profitFactor: number | null;
}

async function fetchPerformance(): Promise<TradingPerformance> {
  const response = await fetch("/api/trading/performance");
  if (!response.ok) {
    throw new Error("Failed to fetch trading performance");
  }
  return response.json();
}

export function usePerformance() {
  return useQuery({
    queryKey: ["performance"],
    queryFn: fetchPerformance,
    refetchInterval: 10000, // Refetch every 10 seconds
  });
}
