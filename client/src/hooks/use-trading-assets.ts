import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { TradingAsset } from "@shared/schema";

export function useTradingAssets() {
  return useQuery<TradingAsset[]>({
    queryKey: ["trading-assets"],
    queryFn: async () => {
      const response = await fetch("/api/trading-assets");
      if (!response.ok) {
        throw new Error("Failed to fetch trading assets");
      }
      return response.json();
    },
  });
}

export function useEnabledAssets() {
  return useQuery<string[]>({
    queryKey: ["enabled-assets"],
    queryFn: async () => {
      const response = await fetch("/api/trading-assets/enabled");
      if (!response.ok) {
        throw new Error("Failed to fetch enabled assets");
      }
      return response.json();
    },
  });
}

export function useUpsertTradingAsset() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ symbol, isEnabled }: { symbol: string; isEnabled: boolean }) => {
      const response = await fetch("/api/trading-assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol, isEnabled }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to save trading asset");
      }

      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["trading-assets"] });
      queryClient.invalidateQueries({ queryKey: ["enabled-assets"] });
    },
  });
}

export function useUpdateTradingAsset() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ symbol, isEnabled }: { symbol: string; isEnabled: boolean }) => {
      const response = await fetch(`/api/trading-assets/${symbol}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isEnabled }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to update trading asset");
      }

      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["trading-assets"] });
      queryClient.invalidateQueries({ queryKey: ["enabled-assets"] });
    },
  });
}
