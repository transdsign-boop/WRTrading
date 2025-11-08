import { useQuery, keepPreviousData } from "@tanstack/react-query";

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

async function fetchPerformance(credentialId?: string): Promise<TradingPerformance> {
  const url = credentialId
    ? `/api/trading/performance?credentialId=${credentialId}`
    : "/api/trading/performance";
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("Failed to fetch trading performance");
  }
  return response.json();
}

export function usePerformance(credentialId?: string | null) {
  return useQuery({
    queryKey: ["performance", credentialId],
    queryFn: () => fetchPerformance(credentialId || undefined),
    enabled: !!credentialId, // Only run if we have a credentialId
    refetchInterval: 10000, // Refetch every 10 seconds
    placeholderData: keepPreviousData, // Keep showing previous credential's data while loading
  });
}
