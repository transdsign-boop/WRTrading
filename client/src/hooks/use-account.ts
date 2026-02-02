import { useQuery, keepPreviousData } from "@tanstack/react-query";

export interface AccountInfo {
  totalBalance: string;
  availableBalance: string;
  totalPnl: string;
  profitPercentage?: number;
  initialBalance?: string;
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

export function useAccount(credentialId?: string | null) {
  return useQuery<AccountInfo>({
    queryKey: ["account", credentialId],
    queryFn: async () => {
      const url = credentialId
        ? `/api/account?credentialId=${credentialId}`
        : "/api/account";
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error("Failed to fetch account information");
      }
      return response.json();
    },
    enabled: !!credentialId, // Only run if we have a credentialId
    refetchInterval: 20000, // Refresh every 20 seconds
    placeholderData: keepPreviousData, // Keep showing previous credential's data while loading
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
