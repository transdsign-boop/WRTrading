import { useState, useMemo } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Search, TrendingDown, Plus } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useCredentialContext } from "@/lib/credential-context";

export function AssetSelector() {
  const { selectedCredentialId } = useCredentialContext();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [searchQuery, setSearchQuery] = useState("");
  const [minLiquidations, setMinLiquidations] = useState<string>("");
  const [showSearchResults, setShowSearchResults] = useState(false);

  // Fetch strategies for the selected credential
  const { data: strategies = [] } = useQuery<any[]>({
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
  const { data: liquidationCounts } = useQuery<Record<string, number>>({
    queryKey: ["liquidation-counts"],
    queryFn: async () => {
      const response = await fetch("/api/liquidations/counts-by-asset");
      if (!response.ok) {
        throw new Error("Failed to fetch liquidation counts");
      }
      return response.json();
    },
  });

  // Get enabled strategy symbols
  const enabledSymbols = useMemo(() => {
    return new Set(strategies.filter(s => s.enabled).map(s => s.symbol));
  }, [strategies]);

  // Get all available assets sorted by liquidation count
  const allAvailableAssets = useMemo(() => {
    if (!liquidationCounts) return [];

    return Object.entries(liquidationCounts)
      .filter(([symbol]) => !enabledSymbols.has(symbol))
      .map(([symbol, count]) => ({ symbol, count }))
      .sort((a, b) => b.count - a.count);
  }, [liquidationCounts, enabledSymbols]);

  // Filter available assets based on search and min liquidations
  const filteredAssets = useMemo(() => {
    const minLiqCount = minLiquidations ? parseInt(minLiquidations) : 0;

    return allAvailableAssets
      .filter(({ symbol, count }) => {
        const matchesSearch = searchQuery ? symbol.toLowerCase().includes(searchQuery.toLowerCase()) : true;
        const meetsMinLiquidations = count >= minLiqCount;
        return matchesSearch && meetsMinLiquidations;
      })
      .slice(0, 50); // Show top 50 results
  }, [allAvailableAssets, searchQuery, minLiquidations]);

  const addAssetMutation = useMutation({
    mutationFn: async (symbol: string) => {
      const response = await fetch("/api/trading/strategies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol,
          enabled: true,
          credentialId: selectedCredentialId,
          // Default values for new strategies
          takeProfitPercent: "2",
          stopLossPercent: "1",
          leverage: 5,
          marginType: "isolated",
          minLiquidationPercentile: 20, // Legacy field, not used - tier system determines minimum
          basePositionSizePercent: "2",
          dcaMultiplier: "1.5",
          maxPositionSizePercent: "20",
          cooldownSeconds: 60,
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to add asset");
      }

      return response.json();
    },
    onSuccess: (_, symbol) => {
      queryClient.invalidateQueries({ queryKey: ["trading-strategies", selectedCredentialId] });
      setSearchQuery("");
      setShowSearchResults(false);

      toast({
        title: "Asset added",
        description: `${symbol} has been added to active strategies`,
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

  const handleAddAsset = (symbol: string) => {
    addAssetMutation.mutate(symbol);
  };

  return (
    <div className="space-y-3 relative">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search assets to add..."
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setShowSearchResults(true);
            }}
            onFocus={() => setShowSearchResults(true)}
            onBlur={() => {
              // Delay to allow click on dropdown items
              setTimeout(() => setShowSearchResults(false), 200);
            }}
            className="pl-9"
          />
        </div>
        <Input
          type="number"
          placeholder="Min liquidations"
          value={minLiquidations}
          onChange={(e) => {
            setMinLiquidations(e.target.value);
            setShowSearchResults(true);
          }}
          className="w-36"
          min="0"
        />
      </div>

      {showSearchResults && filteredAssets.length > 0 && (
        <div className="absolute z-50 w-full border rounded-lg p-2 bg-card shadow-lg space-y-1 max-h-96 overflow-y-auto">
          <div className="text-xs text-muted-foreground px-2 py-1 sticky top-0 bg-card border-b">
            Showing {filteredAssets.length} asset{filteredAssets.length !== 1 ? 's' : ''} (sorted by liquidation count)
          </div>
          {filteredAssets.map((asset) => (
            <div
              key={asset.symbol}
              className="flex items-center justify-between p-2 rounded hover:bg-accent/50 transition-colors"
            >
              <div className="flex items-center gap-2">
                <span className="font-mono font-medium">{asset.symbol}</span>
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  <TrendingDown className="w-3 h-3" />
                  <span>{asset.count.toLocaleString()}</span>
                </div>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => handleAddAsset(asset.symbol)}
                disabled={addAssetMutation.isPending}
              >
                <Plus className="w-4 h-4 mr-1" />
                Add
              </Button>
            </div>
          ))}
        </div>
      )}

      {showSearchResults && filteredAssets.length === 0 && (
        <div className="absolute z-50 w-full border rounded-lg p-4 bg-card shadow-lg text-center text-sm text-muted-foreground">
          No assets found matching your criteria
        </div>
      )}
    </div>
  );
}
