import { useState, useMemo } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Coins, TrendingDown } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useCredentialContext } from "@/lib/credential-context";

interface AssetStrategy {
  id: string;
  symbol: string;
  enabled: boolean;
  takeProfitPercent: string;
  stopLossPercent: string;
  leverage: number;
  marginType: string;
  minLiquidationPercentile: number;
  basePositionSizePercent: string;
  dcaMultiplier: string;
  maxPositionSizePercent: string;
  cooldownSeconds: number;
}

export function AssetSelector() {
  const { selectedCredentialId } = useCredentialContext();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  // Fetch strategies for the selected credential
  const { data: strategies = [], isLoading: strategiesLoading } = useQuery<AssetStrategy[]>({
    queryKey: ["trading-strategies", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/strategies?credentialId=${selectedCredentialId}`
        : "/api/trading/strategies";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch strategies");
      return res.json();
    },
    enabled: !!selectedCredentialId,
  });

  // Fetch liquidation counts from the API
  const { data: liquidationCounts, isLoading: countsLoading } = useQuery<Record<string, number>>({
    queryKey: ["liquidation-counts"],
    queryFn: async () => {
      const response = await fetch("/api/liquidations/counts-by-asset");
      if (!response.ok) {
        throw new Error("Failed to fetch liquidation counts");
      }
      return response.json();
    },
  });

  // Combine all assets from liquidation counts and strategies
  const allAssets = useMemo(() => {
    const assetMap = new Map<string, { symbol: string; isEnabled: boolean; count: number }>();

    // Add all assets from liquidation counts
    if (liquidationCounts) {
      Object.entries(liquidationCounts).forEach(([symbol, count]) => {
        assetMap.set(symbol, { symbol, isEnabled: false, count });
      });
    }

    // Update with strategy preferences for this credential
    if (strategies) {
      strategies.forEach((strategy) => {
        const existing = assetMap.get(strategy.symbol);
        assetMap.set(strategy.symbol, {
          symbol: strategy.symbol,
          isEnabled: strategy.enabled,
          count: existing?.count || 0,
        });
      });
    }

    // Convert to array and sort by count (descending)
    return Array.from(assetMap.values()).sort((a, b) => b.count - a.count);
  }, [liquidationCounts, strategies]);

  const toggleAssetMutation = useMutation({
    mutationFn: async ({ symbol, newState }: { symbol: string; newState: boolean }) => {
      const response = await fetch("/api/trading/strategies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol,
          enabled: newState,
          credentialId: selectedCredentialId,
          // Include default values for new strategies
          takeProfitPercent: "2",
          stopLossPercent: "1",
          leverage: 5,
          marginType: "isolated",
          minLiquidationPercentile: 75,
          basePositionSizePercent: "2",
          dcaMultiplier: "1.5",
          maxPositionSizePercent: "20",
          cooldownSeconds: 60,
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to update strategy");
      }

      return response.json();
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["trading-strategies", selectedCredentialId] });

      toast({
        title: variables.newState ? "Enabled for trading" : "Disabled for trading",
        description: `${variables.symbol} ${variables.newState ? "is now active" : "has been disabled"}`,
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handleToggleAsset = (symbol: string, currentState: boolean) => {
    toggleAssetMutation.mutate({ symbol, newState: !currentState });
  };

  const enabledCount = allAssets.filter(a => a.isEnabled).length;
  const isLoading = strategiesLoading || countsLoading;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Coins className="w-5 h-5 text-primary" />
            <CardTitle>Trading Assets</CardTitle>
          </div>
          <Badge variant="secondary">
            {enabledCount} enabled
          </Badge>
        </div>
        <CardDescription>
          Toggle assets to enable automated trading with default strategy. All liquidations are captured, but the trading engine will only act on enabled assets. Customize strategies for individual assets below.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="space-y-3">
            {[...Array(5)].map((_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : allAssets.length > 0 ? (
          <div className="space-y-2 max-h-[500px] overflow-y-auto">
            {allAssets.map((asset) => (
              <div
                key={asset.symbol}
                className="flex items-center justify-between p-3 rounded-lg border bg-card hover:bg-accent/50 transition-colors"
              >
                <div className="flex items-center gap-3 flex-1">
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold">{asset.symbol}</span>
                      {asset.isEnabled && (
                        <Badge variant="default" className="text-xs">Trading</Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-xs text-muted-foreground">
                      <TrendingDown className="w-3 h-3" />
                      <span>{asset.count.toLocaleString()} liquidation{asset.count !== 1 ? 's' : ''}</span>
                    </div>
                  </div>
                </div>
                <Switch
                  checked={asset.isEnabled}
                  onCheckedChange={() => handleToggleAsset(asset.symbol, asset.isEnabled)}
                  disabled={toggleAssetMutation.isPending}
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="text-center py-8 text-muted-foreground">
            <Coins className="w-12 h-12 mx-auto mb-2 opacity-50" />
            <p>No liquidation data available yet</p>
            <p className="text-sm">Assets will appear here once liquidations are captured</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
