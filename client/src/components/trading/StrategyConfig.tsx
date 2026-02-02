import { useState, useEffect, useRef, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { Settings2, Save, RefreshCw, Copy, ChevronDown, ChevronUp, Trash2, Plus, Search } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useCredentialContext } from "@/lib/credential-context";

interface TradingConfig {
  id: string;
  enabled: boolean;
  positionDirectionMode: "long_only" | "both" | "short_only";
  maxConcurrentPositions: number;
  maxCapitalPerAssetPercent: string;
  globalTakeProfitPercent?: string;
  globalStopLossPercent?: string;
  entryDelayMinutes?: number;
}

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
  longLiquidationStrategy: string;
  shortLiquidationStrategy: string;
  longBasePositionSizePercent?: string | null;
  shortBasePositionSizePercent?: string | null;
  // 3-Tier Position Sizing
  tier1Percentile?: number;
  tier1PositionSize?: string;
  tier2Percentile?: number;
  tier2PositionSize?: string;
  tier3Percentile?: number;
  tier3PositionSize?: string;
}

interface StrategyConfigProps {
  onConfigModified?: () => void;
}

export function StrategyConfig({
  onConfigModified,
}: StrategyConfigProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [selectedSymbol, setSelectedSymbol] = useState<string>("");
  const [expandedSymbol, setExpandedSymbol] = useState<string | null>(null);
  const [localStrategy, setLocalStrategy] = useState<Partial<AssetStrategy>>({});
  const [localGlobalConfig, setLocalGlobalConfig] = useState<Partial<TradingConfig>>({});
  const [newAssetSymbol, setNewAssetSymbol] = useState("");

  const [symbolSearch, setSymbolSearch] = useState("");
  const [showSymbolDropdown, setShowSymbolDropdown] = useState(false);
  const symbolDropdownRef = useRef<HTMLDivElement>(null);

  // Use the selected credential from the context
  const { selectedCredentialId, selectedCredential } = useCredentialContext();

  // Fetch available Bybit USDT perpetual symbols
  const { data: availableSymbols = [], isLoading: symbolsLoading } = useQuery<string[]>({
    queryKey: ["available-symbols"],
    queryFn: async () => {
      const res = await fetch("/api/trading/symbols");
      if (!res.ok) throw new Error("Failed to fetch symbols");
      return res.json();
    },
    staleTime: 5 * 60 * 1000, // cache for 5 minutes
  });

  // Close dropdown on outside click
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (symbolDropdownRef.current && !symbolDropdownRef.current.contains(e.target as Node)) {
        setShowSymbolDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  // Fetch global config for the selected credential
  const { data: globalConfig } = useQuery<TradingConfig>({
    queryKey: ["trading-config", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/config?credentialId=${selectedCredentialId}`
        : "/api/trading/config";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch config");
      return res.json();
    },
    enabled: !!selectedCredentialId,
  });

  // Fetch all strategies for the selected credential
  const { data: strategies = [] } = useQuery<AssetStrategy[]>({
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

  // Derive enabled assets from strategies for this credential
  const enabledAssets = strategies.filter(s => s.enabled).map(s => s.symbol);

  // Filter symbols based on search, excluding already-enabled ones
  const filteredSymbols = useMemo(() => {
    const enabledSet = new Set(enabledAssets);
    return availableSymbols
      .filter(s => !enabledSet.has(s))
      .filter(s => !symbolSearch || s.toLowerCase().includes(symbolSearch.toLowerCase()))
      .slice(0, 50); // limit dropdown to 50 results
  }, [availableSymbols, enabledAssets, symbolSearch]);

  // Mutation to add a new asset strategy
  const addAssetMutation = useMutation({
    mutationFn: async (symbol: string) => {
      const response = await fetch("/api/trading/strategies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol,
          enabled: true,
          credentialId: selectedCredentialId,
          takeProfitPercent: "2",
          stopLossPercent: "1",
          leverage: 5,
          marginType: "isolated",
          minLiquidationPercentile: 20,
          basePositionSizePercent: "2",
          dcaMultiplier: "1.5",
          maxPositionSizePercent: "20",
          cooldownSeconds: 60,
        }),
      });
      if (!response.ok) throw new Error("Failed to add asset");
      return response.json();
    },
    onSuccess: (_, symbol) => {
      queryClient.invalidateQueries({ queryKey: ["trading-strategies", selectedCredentialId] });
      setNewAssetSymbol("");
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

  const updateGlobalMutation = useMutation({
    mutationFn: async (config: Partial<TradingConfig>) => {
      const res = await fetch("/api/trading/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...config,
          credentialId: selectedCredentialId,
        }),
      });
      if (!res.ok) throw new Error("Failed to update config");
      return res.json();
    },
    onSuccess: (data) => {
      toast({ title: "Config Updated", description: "Global trading config saved" });
      // Update the cache with the returned data
      queryClient.setQueryData(["trading-config", selectedCredentialId], data);
    },
  });

  const updateStrategyMutation = useMutation({
    mutationFn: async (strategy: Partial<AssetStrategy> & { symbol: string }) => {
      const res = await fetch("/api/trading/strategies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...strategy,
          credentialId: selectedCredentialId,
        }),
      });
      if (!res.ok) throw new Error("Failed to update strategy");
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Strategy Updated", description: "Asset strategy saved" });
      queryClient.invalidateQueries({ queryKey: ["trading-strategies", selectedCredentialId] });
      onConfigModified?.();
    },
  });

  const deleteStrategyMutation = useMutation({
    mutationFn: async (symbol: string) => {
      const res = await fetch("/api/trading/strategies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol,
          enabled: false,
          credentialId: selectedCredentialId,
        }),
      });
      if (!res.ok) throw new Error("Failed to delete strategy");
      return res.json();
    },
    onSuccess: (_, symbol) => {
      toast({ title: "Strategy Removed", description: `${symbol} removed from active strategies` });
      queryClient.invalidateQueries({ queryKey: ["trading-strategies", selectedCredentialId] });
      if (selectedSymbol === symbol) {
        setSelectedSymbol("");
        setExpandedSymbol(null);
      }
      onConfigModified?.();
    },
  });

  // Get or create default strategy for selected symbol
  const selectedStrategy = strategies.find((s) => s.symbol === selectedSymbol);

  // Create default strategy values for display if none exists
  const displayStrategy = selectedStrategy || (selectedSymbol ? {
    id: "",
    symbol: selectedSymbol,
    enabled: false,
    takeProfitPercent: "2",
    stopLossPercent: "1",
    leverage: 5,
    marginType: "isolated",
    minLiquidationPercentile: 20, // Legacy field, not used - tier system determines minimum
    basePositionSizePercent: "2",
    dcaMultiplier: "1.5",
    maxPositionSizePercent: "20",
    cooldownSeconds: 60,
    longLiquidationStrategy: "reversal",
    shortLiquidationStrategy: "reversal",
    longBasePositionSizePercent: null,
    shortBasePositionSizePercent: null,
  } : null);

  // Update local state when global config changes
  useEffect(() => {
    if (globalConfig) {
      setLocalGlobalConfig(globalConfig);
    }
  }, [globalConfig]);

  // Update local state when strategy changes
  useEffect(() => {
    if (displayStrategy) {
      setLocalStrategy(displayStrategy);
    }
  }, [displayStrategy?.id, selectedSymbol, displayStrategy?.takeProfitPercent, displayStrategy?.stopLossPercent]);

  // Helper to update global config field
  const updateGlobalField = (field: string, value: any) => {
    setLocalGlobalConfig((prev) => ({ ...prev, [field]: value }));
  };

  const saveGlobalField = (field: string, value: any) => {
    updateGlobalMutation.mutate({ [field]: value });
  };

  // Helper to update strategy field and save on blur
  const updateField = (field: string, value: any) => {
    setLocalStrategy((prev) => ({ ...prev, [field]: value }));
  };

  const saveField = (field: string, value: any) => {
    updateStrategyMutation.mutate({
      symbol: selectedSymbol,
      [field]: value,
    });
  };

  // Apply current strategy to all enabled assets
  const applyToAllMutation = useMutation({
    mutationFn: async () => {
      // Apply strategy settings (excluding symbol and id) to all enabled assets
      const promises = enabledAssets.map((symbol) =>
        fetch("/api/trading/strategies", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol,
            enabled: true,
            takeProfitPercent: localStrategy.takeProfitPercent,
            stopLossPercent: localStrategy.stopLossPercent,
            leverage: localStrategy.leverage,
            marginType: localStrategy.marginType,
            minLiquidationPercentile: localStrategy.minLiquidationPercentile,
            basePositionSizePercent: localStrategy.basePositionSizePercent,
            dcaMultiplier: localStrategy.dcaMultiplier,
            maxPositionSizePercent: localStrategy.maxPositionSizePercent,
            cooldownSeconds: localStrategy.cooldownSeconds,
            longLiquidationStrategy: localStrategy.longLiquidationStrategy,
            shortLiquidationStrategy: localStrategy.shortLiquidationStrategy,
            longBasePositionSizePercent: localStrategy.longBasePositionSizePercent,
            shortBasePositionSizePercent: localStrategy.shortBasePositionSizePercent,
            credentialId: selectedCredentialId,
          }),
        }).then((res) => {
          if (!res.ok) throw new Error(`Failed to update ${symbol}`);
          return res.json();
        })
      );
      return Promise.all(promises);
    },
    onSuccess: () => {
      toast({
        title: "Applied to All Assets",
        description: `Strategy settings applied to ${enabledAssets.length} enabled asset(s)`,
      });
      queryClient.invalidateQueries({ queryKey: ["trading-strategies", selectedCredentialId] });
      onConfigModified?.();
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error.message || "Failed to apply settings to all assets",
        variant: "destructive",
      });
    },
  });

  // Apply fields to all enabled assets (supports single field or multiple fields)
  const [applyingField, setApplyingField] = useState<string | null>(null);
  const applyFieldToAllMutation = useMutation({
    mutationFn: async ({ fields, label }: { fields: Record<string, any>; label: string }) => {
      const fieldKey = Object.keys(fields).join(',');
      setApplyingField(fieldKey);
      console.log(`Applying ${fieldKey} to ${enabledAssets.length} enabled assets:`, enabledAssets);
      const promises = enabledAssets.map((symbol) =>
        fetch("/api/trading/strategies", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol,
            ...fields,
            credentialId: selectedCredentialId,
          }),
        }).then((res) => {
          if (!res.ok) throw new Error(`Failed to update ${symbol}`);
          return res.json();
        })
      );
      const results = await Promise.all(promises);
      console.log(`Successfully applied fields to ${results.length} assets`);
      return { promises: results, label };
    },
    onSuccess: (data) => {
      toast({
        title: "Applied to All Assets",
        description: `${data.label} applied to ${enabledAssets.length} asset(s)`,
      });
      queryClient.invalidateQueries({ queryKey: ["trading-strategies", selectedCredentialId] });
      setApplyingField(null);
      onConfigModified?.();
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error.message || "Failed to apply fields to all assets",
        variant: "destructive",
      });
      setApplyingField(null);
    },
  });

  // Standard leverage options
  const leverageOptions = [1, 2, 3, 5, 10, 15, 20, 25, 50, 75, 100, 125, 150, 200, 250, 300];

  // Helper component to render apply-to-all button for fields
  const ApplyFieldButton = ({ fields, label }: { fields: Record<string, any>; label: string }) => {
    const fieldKey = Object.keys(fields).join(',');
    const isApplying = applyingField === fieldKey;
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 w-7 p-0"
              disabled={isApplying || enabledAssets.length === 0}
              onClick={() => applyFieldToAllMutation.mutate({ fields, label })}
            >
              {isApplying ? (
                <RefreshCw className="h-3 w-3 animate-spin" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p className="text-xs">Apply {label} to all {enabledAssets.length} assets</p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  };

  return (
    <div className="space-y-4">
      {/* Credential Context Banner */}
      {selectedCredential && (
        <div className="flex items-center justify-between p-3 rounded-lg bg-zinc-800/50 border border-zinc-700/50">
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="text-xs">
              Credential
            </Badge>
            <span className="text-sm font-medium">{selectedCredential.name}</span>
          </div>
          <p className="text-xs text-zinc-950 dark:text-zinc-400">
            Settings on this page are specific to this credential
          </p>
        </div>
      )}

      {/* Global Configuration */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Settings2 className="h-5 w-5" />
            Global Configuration
          </CardTitle>
          <CardDescription>
            Trading parameters for this account
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-6 md:grid-cols-3">
            <div className="flex items-center justify-between">
              <Label htmlFor="global-enabled">Trading Enabled</Label>
              <Switch
                id="global-enabled"
                checked={globalConfig?.enabled ?? false}
                onCheckedChange={(enabled) =>
                  updateGlobalMutation.mutate({ enabled })
                }
              />
            </div>

            <div className="space-y-2">
              <Label>Position Direction</Label>
              <p className="text-xs text-muted-foreground">
                Control which position types are allowed
              </p>
              {(() => {
                const currentMode = globalConfig?.positionDirectionMode || "both";
                return (
                  <div className="flex gap-1 p-1 bg-zinc-800/50 rounded-lg">
                    <button
                      type="button"
                      className={`flex-1 h-8 text-xs font-medium rounded-md transition-colors ${
                        currentMode === "long_only"
                          ? "bg-green-600 text-white"
                          : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-700/50"
                      }`}
                      onClick={() => updateGlobalMutation.mutate({ positionDirectionMode: "long_only" })}
                    >
                      Long Only
                    </button>
                    <button
                      type="button"
                      className={`flex-1 h-8 text-xs font-medium rounded-md transition-colors ${
                        currentMode === "both"
                          ? "bg-blue-600 text-white"
                          : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-700/50"
                      }`}
                      onClick={() => updateGlobalMutation.mutate({ positionDirectionMode: "both" })}
                    >
                      Both
                    </button>
                    <button
                      type="button"
                      className={`flex-1 h-8 text-xs font-medium rounded-md transition-colors ${
                        currentMode === "short_only"
                          ? "bg-red-600 text-white"
                          : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-700/50"
                      }`}
                      onClick={() => updateGlobalMutation.mutate({ positionDirectionMode: "short_only" })}
                    >
                      Short Only
                    </button>
                  </div>
                );
              })()}
            </div>

            <div className="space-y-2">
              <Label htmlFor="max-positions">Max Concurrent Positions</Label>
              <Input
                id="max-positions"
                type="number"
                min="1"
                max="20"
                value={localGlobalConfig?.maxConcurrentPositions ?? ""}
                onChange={(e) => updateGlobalField("maxConcurrentPositions", parseInt(e.target.value))}
                onBlur={(e) => saveGlobalField("maxConcurrentPositions", parseInt(e.target.value))}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="entry-delay">Entry Delay (minutes)</Label>
              <p className="text-xs text-muted-foreground">
                Wait time before entry
              </p>
              <Select
                value={String(localGlobalConfig?.entryDelayMinutes ?? 0)}
                onValueChange={(value) => {
                  updateGlobalField("entryDelayMinutes", parseInt(value));
                  saveGlobalField("entryDelayMinutes", parseInt(value));
                }}
              >
                <SelectTrigger id="entry-delay">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">0 (Immediate)</SelectItem>
                  <SelectItem value="1">1 min</SelectItem>
                  <SelectItem value="2">2 min</SelectItem>
                  <SelectItem value="3">3 min</SelectItem>
                  <SelectItem value="4">4 min</SelectItem>
                  <SelectItem value="5">5 min</SelectItem>
                  <SelectItem value="6">6 min</SelectItem>
                  <SelectItem value="7">7 min</SelectItem>
                  <SelectItem value="8">8 min</SelectItem>
                  <SelectItem value="9">9 min</SelectItem>
                  <SelectItem value="10">10 min</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Active Strategies with Expandable Settings */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Active Strategies
          </CardTitle>
          <CardDescription>
            {strategies.filter((s) => s.enabled).length} active strateg{strategies.filter((s) => s.enabled).length === 1 ? 'y' : 'ies'}. Click to expand and modify settings.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Add Asset - Searchable Dropdown */}
          <div className="relative" ref={symbolDropdownRef}>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500" />
                <Input
                  placeholder={symbolsLoading ? "Loading symbols..." : "Search Bybit assets (e.g. BTC, ETH, SOL)"}
                  value={symbolSearch}
                  onChange={(e) => {
                    setSymbolSearch(e.target.value.toUpperCase());
                    setShowSymbolDropdown(true);
                  }}
                  onFocus={() => setShowSymbolDropdown(true)}
                  className="pl-9"
                />
              </div>
            </div>
            {showSymbolDropdown && symbolSearch.length > 0 && (
              <div className="absolute z-50 top-full mt-1 left-0 right-0 max-h-60 overflow-y-auto rounded-lg border border-zinc-700 bg-zinc-900 shadow-xl">
                {filteredSymbols.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-zinc-500">
                    {symbolsLoading ? "Loading..." : "No matching symbols found"}
                  </div>
                ) : (
                  filteredSymbols.map((symbol) => (
                    <button
                      key={symbol}
                      type="button"
                      className="w-full text-left px-3 py-1.5 text-sm hover:bg-zinc-800 transition-colors flex items-center justify-between"
                      onClick={() => {
                        addAssetMutation.mutate(symbol);
                        setSymbolSearch("");
                        setShowSymbolDropdown(false);
                      }}
                      disabled={addAssetMutation.isPending}
                    >
                      <span className="font-mono text-xs">{symbol}</span>
                      <Plus className="h-3 w-3 text-zinc-500" />
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <Separator />

          <div className="grid gap-2 grid-cols-1 sm:grid-cols-2 md:grid-cols-3">
            {strategies
              .filter((s) => s.enabled)
              .map((strategy) => {
                const isExpanded = expandedSymbol === strategy.symbol;
                const isSelected = selectedSymbol === strategy.symbol;

                return (
                  <Collapsible
                    key={strategy.symbol}
                    open={isExpanded}
                    onOpenChange={(open) => {
                      setExpandedSymbol(open ? strategy.symbol : null);
                      if (open) {
                        setSelectedSymbol(strategy.symbol);
                      }
                    }}
                  >
                    <Card className="border-primary/20">
                      <CollapsibleTrigger asChild>
                        <CardContent className="p-2.5 space-y-1.5 cursor-pointer hover:bg-zinc-800/30 transition-colors">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-sm">{strategy.symbol}</span>
                            <div className="flex items-center gap-1.5">
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-5 w-5 p-0 hover:bg-red-500/20 hover:text-red-500"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  deleteStrategyMutation.mutate(strategy.symbol);
                                }}
                                disabled={deleteStrategyMutation.isPending}
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                              <Badge className="text-[10px] px-1.5 py-0">{strategy.leverage}x</Badge>
                              {isExpanded ? (
                                <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                              )}
                            </div>
                          </div>
                          {/* Strategy indicator */}
                          <div className="text-[10px] text-muted-foreground flex items-center gap-1.5 flex-wrap">
                            <span className={`${(strategy.longLiquidationStrategy || 'reversal') === 'reversal' ? 'text-cyan-400' : 'text-amber-400'}`}>
                              L:{(strategy.longLiquidationStrategy || 'reversal') === 'reversal' ? 'R' : 'C'}
                            </span>
                            <span className="text-zinc-600">|</span>
                            <span className={`${(strategy.shortLiquidationStrategy || 'reversal') === 'reversal' ? 'text-cyan-400' : 'text-amber-400'}`}>
                              S:{(strategy.shortLiquidationStrategy || 'reversal') === 'reversal' ? 'R' : 'C'}
                            </span>
                            <span className="text-zinc-600">|</span>
                            <span className="text-zinc-500">TP:{strategy.takeProfitPercent}%</span>
                            <span className="text-zinc-500">SL:{strategy.stopLossPercent}%</span>
                          </div>
                          {/* Tier summary */}
                          <div className="text-[9px] text-zinc-600 flex items-center gap-1">
                            <span>Tiers:</span>
                            <span className="text-zinc-500">P{strategy.tier1Percentile ?? 20}→{strategy.tier1PositionSize ?? 1}%</span>
                            <span className="text-zinc-500">P{strategy.tier2Percentile ?? 60}→{strategy.tier2PositionSize ?? 3}%</span>
                            <span className="text-zinc-500">P{strategy.tier3Percentile ?? 95}→{strategy.tier3PositionSize ?? 5}%</span>
                          </div>
                        </CardContent>
                      </CollapsibleTrigger>

                      <CollapsibleContent>
                        <CardContent className="pt-0 pb-2 px-2 border-t border-zinc-700/50">
                          <div className="pt-2 space-y-1.5">
                            {/* Row 1: TP, SL, Leverage */}
                            <div className="flex items-end gap-1">
                              <div className="flex-1 grid grid-cols-3 gap-2">
                                <div>
                                  <Label className="text-[9px] text-zinc-500 mb-0.5 block">TP%</Label>
                                  <Input
                                    type="number"
                                    min="0.01"
                                    max="50"
                                    step="0.01"
                                    value={isSelected ? (localStrategy.takeProfitPercent || "") : strategy.takeProfitPercent}
                                    onChange={(e) => updateField("takeProfitPercent", e.target.value)}
                                    onBlur={(e) => saveField("takeProfitPercent", e.target.value)}
                                    className="h-7 text-xs px-2"
                                  />
                                </div>
                                <div>
                                  <Label className="text-[9px] text-zinc-500 mb-0.5 block">SL%</Label>
                                  <Input
                                    type="number"
                                    min="0.01"
                                    max="50"
                                    step="0.01"
                                    value={isSelected ? (localStrategy.stopLossPercent || "") : strategy.stopLossPercent}
                                    onChange={(e) => updateField("stopLossPercent", e.target.value)}
                                    onBlur={(e) => saveField("stopLossPercent", e.target.value)}
                                    className="h-7 text-xs px-2"
                                  />
                                </div>
                                <div>
                                  <Label className="text-[9px] text-zinc-500 mb-0.5 block">Leverage</Label>
                                  <Select
                                    value={isSelected ? (localStrategy.leverage?.toString() || strategy.leverage.toString()) : strategy.leverage.toString()}
                                    onValueChange={(value) => {
                                      updateField("leverage", parseInt(value));
                                      saveField("leverage", parseInt(value));
                                    }}
                                  >
                                    <SelectTrigger className="h-7 text-xs px-2">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {leverageOptions.map((lev) => (
                                        <SelectItem key={lev} value={lev.toString()}>
                                          {lev}x
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </div>
                              </div>
                              <ApplyFieldButton fields={{ takeProfitPercent: localStrategy.takeProfitPercent, stopLossPercent: localStrategy.stopLossPercent, leverage: localStrategy.leverage }} label="TP/SL/Lev" />
                            </div>

                            {/* Row 2: Max Pos, DCA, Cooldown, Margin */}
                            <div className="flex items-end gap-1">
                              <div className="flex-1 grid grid-cols-4 gap-2">
                                <div>
                                  <Label className="text-[9px] text-zinc-500 mb-0.5 block">Max Pos%</Label>
                                  <Input
                                    type="number"
                                    min="0.01"
                                    max="100"
                                    step="0.01"
                                    value={isSelected ? (localStrategy.maxPositionSizePercent || "") : strategy.maxPositionSizePercent}
                                    onChange={(e) => updateField("maxPositionSizePercent", e.target.value)}
                                    onBlur={(e) => saveField("maxPositionSizePercent", e.target.value)}
                                    className="h-7 text-xs px-2"
                                  />
                                </div>
                                <div>
                                  <Label className="text-[9px] text-zinc-500 mb-0.5 block">DCA</Label>
                                  <Input
                                    type="number"
                                    min="1"
                                    max="5"
                                    step="0.1"
                                    value={isSelected ? (localStrategy.dcaMultiplier || "") : strategy.dcaMultiplier}
                                    onChange={(e) => updateField("dcaMultiplier", e.target.value)}
                                    onBlur={(e) => saveField("dcaMultiplier", e.target.value)}
                                    className="h-7 text-xs px-2"
                                  />
                                </div>
                                <div>
                                  <Label className="text-[9px] text-zinc-500 mb-0.5 block">Cooldown</Label>
                                  <Input
                                    type="number"
                                    min="0"
                                    max="3600"
                                    value={isSelected ? (localStrategy.cooldownSeconds || "") : strategy.cooldownSeconds}
                                    onChange={(e) => updateField("cooldownSeconds", parseInt(e.target.value))}
                                    onBlur={(e) => saveField("cooldownSeconds", parseInt(e.target.value))}
                                    className="h-7 text-xs px-2"
                                  />
                                </div>
                                <div>
                                  <Label className="text-[9px] text-zinc-500 mb-0.5 block">Margin</Label>
                                  <Select
                                    value={isSelected ? (localStrategy.marginType || strategy.marginType) : strategy.marginType}
                                    onValueChange={(value) => {
                                      updateField("marginType", value);
                                      saveField("marginType", value);
                                    }}
                                  >
                                    <SelectTrigger className="h-7 text-xs px-2">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="isolated">Isolated</SelectItem>
                                      <SelectItem value="cross">Cross</SelectItem>
                                    </SelectContent>
                                  </Select>
                                </div>
                              </div>
                              <ApplyFieldButton fields={{ maxPositionSizePercent: localStrategy.maxPositionSizePercent, dcaMultiplier: localStrategy.dcaMultiplier, cooldownSeconds: localStrategy.cooldownSeconds, marginType: localStrategy.marginType }} label="Max/DCA/CD/Margin" />
                            </div>

                            {/* Row 3: Position Size Tiers (P% → Size%) */}
                            <div className="flex items-end gap-1">
                              <div className="flex-1 bg-zinc-800/50 rounded p-1 space-y-0.5">
                                <Label className="text-[8px] text-zinc-400 block">Tiers (Percentile → Size%)</Label>
                                <div className="grid grid-cols-3 gap-1">
                                  {/* Tier 1 */}
                                  <div className="flex items-center gap-0.5">
                                    <span className="text-[8px] text-zinc-500">P</span>
                                    <Input
                                      type="number"
                                      min="0"
                                      max="100"
                                      value={isSelected ? (localStrategy.tier1Percentile ?? strategy.tier1Percentile ?? 20) : (strategy.tier1Percentile ?? 20)}
                                      onChange={(e) => updateField("tier1Percentile", parseInt(e.target.value))}
                                      onBlur={(e) => saveField("tier1Percentile", parseInt(e.target.value))}
                                      className="h-5 text-[10px] px-1 w-8 text-center"
                                    />
                                    <span className="text-[8px] text-zinc-600">→</span>
                                    <Input
                                      type="number"
                                      min="0.01"
                                      max="100"
                                      step="0.01"
                                      value={isSelected ? (localStrategy.tier1PositionSize ?? strategy.tier1PositionSize ?? "1") : (strategy.tier1PositionSize ?? "1")}
                                      onChange={(e) => updateField("tier1PositionSize", e.target.value)}
                                      onBlur={(e) => saveField("tier1PositionSize", e.target.value)}
                                      className="h-5 text-[10px] px-1 w-8 text-center"
                                    />
                                    <span className="text-[8px] text-zinc-500">%</span>
                                  </div>
                                  {/* Tier 2 */}
                                  <div className="flex items-center gap-0.5">
                                    <span className="text-[8px] text-zinc-500">P</span>
                                    <Input
                                      type="number"
                                      min="0"
                                      max="100"
                                      value={isSelected ? (localStrategy.tier2Percentile ?? strategy.tier2Percentile ?? 60) : (strategy.tier2Percentile ?? 60)}
                                      onChange={(e) => updateField("tier2Percentile", parseInt(e.target.value))}
                                      onBlur={(e) => saveField("tier2Percentile", parseInt(e.target.value))}
                                      className="h-5 text-[10px] px-1 w-8 text-center"
                                    />
                                    <span className="text-[8px] text-zinc-600">→</span>
                                    <Input
                                      type="number"
                                      min="0.01"
                                      max="100"
                                      step="0.01"
                                      value={isSelected ? (localStrategy.tier2PositionSize ?? strategy.tier2PositionSize ?? "3") : (strategy.tier2PositionSize ?? "3")}
                                      onChange={(e) => updateField("tier2PositionSize", e.target.value)}
                                      onBlur={(e) => saveField("tier2PositionSize", e.target.value)}
                                      className="h-5 text-[10px] px-1 w-8 text-center"
                                    />
                                    <span className="text-[8px] text-zinc-500">%</span>
                                  </div>
                                  {/* Tier 3 */}
                                  <div className="flex items-center gap-0.5">
                                    <span className="text-[8px] text-zinc-500">P</span>
                                    <Input
                                      type="number"
                                      min="0"
                                      max="100"
                                      value={isSelected ? (localStrategy.tier3Percentile ?? strategy.tier3Percentile ?? 95) : (strategy.tier3Percentile ?? 95)}
                                      onChange={(e) => updateField("tier3Percentile", parseInt(e.target.value))}
                                      onBlur={(e) => saveField("tier3Percentile", parseInt(e.target.value))}
                                      className="h-5 text-[10px] px-1 w-8 text-center"
                                    />
                                    <span className="text-[8px] text-zinc-600">→</span>
                                    <Input
                                      type="number"
                                      min="0.01"
                                      max="100"
                                      step="0.01"
                                      value={isSelected ? (localStrategy.tier3PositionSize ?? strategy.tier3PositionSize ?? "5") : (strategy.tier3PositionSize ?? "5")}
                                      onChange={(e) => updateField("tier3PositionSize", e.target.value)}
                                      onBlur={(e) => saveField("tier3PositionSize", e.target.value)}
                                      className="h-5 text-[10px] px-1 w-8 text-center"
                                    />
                                    <span className="text-[8px] text-zinc-500">%</span>
                                  </div>
                                </div>
                              </div>
                              <ApplyFieldButton fields={{ tier1Percentile: localStrategy.tier1Percentile, tier1PositionSize: localStrategy.tier1PositionSize, tier2Percentile: localStrategy.tier2Percentile, tier2PositionSize: localStrategy.tier2PositionSize, tier3Percentile: localStrategy.tier3Percentile, tier3PositionSize: localStrategy.tier3PositionSize }} label="Tiers" />
                            </div>

                            {/* Row 4: Strategy Mode - inline */}
                            <div className="flex items-center gap-2 pt-1">
                              <Label className="text-[10px] text-zinc-500 whitespace-nowrap">Strategy:</Label>
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] text-zinc-500">L→</span>
                                <Select
                                  value={isSelected ? (localStrategy.longLiquidationStrategy || strategy.longLiquidationStrategy || "reversal") : (strategy.longLiquidationStrategy || "reversal")}
                                  onValueChange={(value) => {
                                    updateField("longLiquidationStrategy", value);
                                    saveField("longLiquidationStrategy", value);
                                  }}
                                >
                                  <SelectTrigger className="h-5 text-[10px] px-1.5 w-14">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="reversal">Rev</SelectItem>
                                    <SelectItem value="continuation">Cont</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] text-zinc-500">S→</span>
                                <Select
                                  value={isSelected ? (localStrategy.shortLiquidationStrategy || strategy.shortLiquidationStrategy || "reversal") : (strategy.shortLiquidationStrategy || "reversal")}
                                  onValueChange={(value) => {
                                    updateField("shortLiquidationStrategy", value);
                                    saveField("shortLiquidationStrategy", value);
                                  }}
                                >
                                  <SelectTrigger className="h-5 text-[10px] px-1.5 w-14">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="reversal">Rev</SelectItem>
                                    <SelectItem value="continuation">Cont</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                              <ApplyFieldButton fields={{ longLiquidationStrategy: localStrategy.longLiquidationStrategy, shortLiquidationStrategy: localStrategy.shortLiquidationStrategy }} label="Strategy" />
                            </div>

                            {/* Row 5: Per-side position sizing - compact */}
                            <div className="flex items-center gap-2">
                              <Label className="text-[10px] text-zinc-500 whitespace-nowrap">Pos Override:</Label>
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] text-zinc-500">L%</span>
                                <Input
                                  type="number"
                                  step="0.1"
                                  min="0"
                                  placeholder="—"
                                  value={isSelected ? (localStrategy.longBasePositionSizePercent || "") : (strategy.longBasePositionSizePercent || "")}
                                  onChange={(e) => updateField("longBasePositionSizePercent", e.target.value || null)}
                                  onBlur={(e) => saveField("longBasePositionSizePercent", e.target.value || null)}
                                  className="h-5 text-[10px] px-1 w-12"
                                />
                              </div>
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] text-zinc-500">S%</span>
                                <Input
                                  type="number"
                                  step="0.1"
                                  min="0"
                                  placeholder="—"
                                  value={isSelected ? (localStrategy.shortBasePositionSizePercent || "") : (strategy.shortBasePositionSizePercent || "")}
                                  onChange={(e) => updateField("shortBasePositionSizePercent", e.target.value || null)}
                                  onBlur={(e) => saveField("shortBasePositionSizePercent", e.target.value || null)}
                                  className="h-5 text-[10px] px-1 w-12"
                                />
                              </div>
                              <ApplyFieldButton fields={{ longBasePositionSizePercent: localStrategy.longBasePositionSizePercent, shortBasePositionSizePercent: localStrategy.shortBasePositionSizePercent }} label="Pos Override" />
                            </div>

                            {/* Apply to All button */}
                            <Button
                              onClick={() => applyToAllMutation.mutate()}
                              disabled={applyToAllMutation.isPending || enabledAssets.length === 0 || !isSelected}
                              className="w-full h-6 text-[10px]"
                              variant="secondary"
                              size="sm"
                            >
                              {applyToAllMutation.isPending ? (
                                <>
                                  <RefreshCw className="w-3 h-3 mr-1 animate-spin" />
                                  Applying...
                                </>
                              ) : (
                                <>
                                  <Save className="w-3 h-3 mr-1" />
                                  Apply to All ({enabledAssets.length})
                                </>
                              )}
                            </Button>
                          </div>
                        </CardContent>
                      </CollapsibleContent>
                    </Card>
                  </Collapsible>
                );
              })}
          </div>
          {strategies.filter((s) => s.enabled).length === 0 && (
            <div className="text-center py-8 text-muted-foreground">
              No active strategies configured
            </div>
          )}
        </CardContent>
      </Card>

    </div>
  );
}

