import { useQuery } from "@tanstack/react-query";

export interface AccountInfo {
  totalBalance: string;
  availableBalance: string;
  totalPnl: string;
  positions: Array<{
    symbol: string;
    side: string;
    amount: number;
    entryPrice: string;
    markPrice: string;
    pnl: string;
    leverage: string;
  }>;
}

export function useAccount() {
  return useQuery<AccountInfo>({
    queryKey: ["account"],
    queryFn: async () => {
      const response = await fetch("/api/account");
      if (!response.ok) {
        throw new Error("Failed to fetch account information");
      }
      return response.json();
    },
    refetchInterval: 5000, // Refresh every 5 seconds
    retry: false,
  });
}

export function useCredentials() {
  return useQuery({
    queryKey: ["credentials"],
    queryFn: async () => {
      const response = await fetch("/api/credentials");
      if (!response.ok) {
        throw new Error("Failed to fetch credentials");
      }
      return response.json();
    },
  });
}
