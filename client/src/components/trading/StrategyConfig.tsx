import { useState, useEffect } from "react";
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
import { Settings2, Save, RefreshCw, Copy, ChevronDown, ChevronUp, Trash2, Download, Eye } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useCredentialContext } from "@/lib/credential-context";
import { AssetSelector } from "@/components/AssetSelector";
import { useSyncedPreference } from "@/hooks/use-synced-preference";

interface TradingConfig {
  id: string;
  enabled: boolean;
  hedgeModeEnabled: boolean;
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
}

interface SavedConfig {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
}

interface StrategyConfigProps {
  loadedConfigName?: string | null;
  onConfigModified?: () => void;
  savedConfigs?: SavedConfig[];
  onSaveClick?: () => void;
  onLoadClick?: (config: SavedConfig) => void;
  onViewClick?: (config: SavedConfig) => void;
  onDeleteClick?: (configId: string, configName: string) => void;
}

export function StrategyConfig({
  loadedConfigName,
  onConfigModified,
  savedConfigs = [],
  onSaveClick,
  onLoadClick,
  onViewClick,
  onDeleteClick
}: StrategyConfigProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [selectedSymbol, setSelectedSymbol] = useState<string>("");
  const [expandedSymbol, setExpandedSymbol] = useState<string | null>(null);
  const [localStrategy, setLocalStrategy] = useState<Partial<AssetStrategy>>({});
  const [localGlobalConfig, setLocalGlobalConfig] = useState<Partial<TradingConfig>>({});

  // Use the selected credential from the context
  const { selectedCredentialId, selectedCredential } = useCredentialContext();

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

  // Fetch leverage brackets for all symbols
  const { data: leverageBrackets = {} } = useQuery<Record<string, number>>({
    queryKey: ["leverage-brackets", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/leverage-brackets?credentialId=${selectedCredentialId}`
        : "/api/trading/leverage-brackets";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch leverage brackets");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });

  // Derive enabled assets from strategies for this credential
  const enabledAssets = strategies.filter(s => s.enabled).map(s => s.symbol);

  // Auto-adjust leverage if it exceeds max available for any asset
  useEffect(() => {
    if (Object.keys(leverageBrackets).length === 0 || strategies.length === 0) return;

    strategies.forEach((strategy) => {
      if (!strategy.enabled) return;
      const maxLeverage = leverageBrackets[strategy.symbol];
      if (maxLeverage && strategy.leverage > maxLeverage) {
        // Silently update to max leverage
        fetch("/api/trading/strategies", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol: strategy.symbol,
            leverage: maxLeverage,
            credentialId: selectedCredentialId,
          }),
        }).then(() => {
          queryClient.invalidateQueries({ queryKey: ["trading-strategies", selectedCredentialId] });
          toast({
            title: "Leverage Adjusted",
            description: `${strategy.symbol} leverage capped to ${maxLeverage}x (max available)`,
          });
        });
      }
    });
  }, [leverageBrackets, strategies, selectedCredentialId]);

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
    minLiquidationPercentile: 75,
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

  // Apply a single field to all enabled assets
  const [applyingField, setApplyingField] = useState<string | null>(null);
  const applyFieldToAllMutation = useMutation({
    mutationFn: async ({ field, value, label }: { field: string; value: any; label: string }) => {
      setApplyingField(field);
      console.log(`Applying ${field}=${value} to ${enabledAssets.length} enabled assets:`, enabledAssets);
      const promises = enabledAssets.map((symbol) =>
        fetch("/api/trading/strategies", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol,
            [field]: value,
            credentialId: selectedCredentialId,
          }),
        }).then((res) => {
          if (!res.ok) throw new Error(`Failed to update ${symbol}`);
          return res.json();
        })
      );
      const results = await Promise.all(promises);
      console.log(`Successfully applied ${field} to ${results.length} assets`);
      return { promises: results, label };
    },
    onSuccess: (data) => {
      toast({
        title: "Field Applied to All Assets",
        description: `${data.label} applied to ${enabledAssets.length} enabled asset(s)`,
      });
      queryClient.invalidateQueries({ queryKey: ["trading-strategies", selectedCredentialId] });
      setApplyingField(null);
      onConfigModified?.();
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error.message || "Failed to apply field to all assets",
        variant: "destructive",
      });
      setApplyingField(null);
    },
  });

  // Generate leverage options based on max leverage for the selected symbol
  const getLeverageOptions = (symbol: string): number[] => {
    const maxLeverage = leverageBrackets[symbol] || 20;
    const options = [1, 2, 3, 5, 10, 15, 20, 25, 50, 75, 100, 125, 150, 200, 250, 300];
    return options.filter(lev => lev <= maxLeverage);
  };

  // Helper component to render apply-to-all button for a field
  const ApplyFieldButton = ({ field, value, label }: { field: string; value: any; label: string }) => {
    const isApplying = applyingField === field;
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 w-8 p-0"
              disabled={isApplying || enabledAssets.length === 0}
              onClick={() => applyFieldToAllMutation.mutate({ field, value, label })}
            >
              {isApplying ? (
                <RefreshCw className="h-3 w-3 animate-spin" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p className="text-xs">Apply this field to all {enabledAssets.length} enabled assets</p>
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

            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label htmlFor="hedge-mode">Hedge Mode</Label>
                <p className="text-xs text-muted-foreground">
                  Allow both LONG and SHORT positions on the same asset
                </p>
              </div>
              <Switch
                id="hedge-mode"
                checked={globalConfig?.hedgeModeEnabled ?? false}
                onCheckedChange={(hedgeModeEnabled) =>
                  updateGlobalMutation.mutate({ hedgeModeEnabled })
                }
              />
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
            <Badge
              variant={loadedConfigName && loadedConfigName !== "unsaved" ? "secondary" : "destructive"}
              className="text-xs"
            >
              {loadedConfigName && loadedConfigName !== "unsaved" ? loadedConfigName : "unsaved"}
            </Badge>
          </CardTitle>
          <CardDescription>
            {strategies.filter((s) => s.enabled).length} active strateg{strategies.filter((s) => s.enabled).length === 1 ? 'y' : 'ies'}. Click to expand and modify settings.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Search to Add Assets */}
          <AssetSelector />

          <Separator />

          <div className="grid gap-2 grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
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
                            <span className="text-zinc-600">|</span>
                            <span className="text-zinc-500">P{strategy.minLiquidationPercentile}</span>
                          </div>
                          {/* Historical Behavior Stats - Compact */}
                          <div className="bg-zinc-900/50 rounded p-1.5 border border-zinc-800">
                            <AssetBehaviorStats
                              symbol={strategy.symbol}
                              minPercentile={strategy.minLiquidationPercentile}
                              threshold={strategy.takeProfitPercent}
                              longStrategy={strategy.longLiquidationStrategy || "reversal"}
                              shortStrategy={strategy.shortLiquidationStrategy || "reversal"}
                            />
                          </div>
                        </CardContent>
                      </CollapsibleTrigger>

                      <CollapsibleContent>
                        <CardContent className="pt-0 space-y-4 border-t border-zinc-700/50">
                          <div className="pt-4 space-y-4">
                            <div className="grid grid-cols-2 gap-4">
                              <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                  <Label className="text-xs">Take Profit (%)</Label>
                                  <ApplyFieldButton
                                    field="takeProfitPercent"
                                    value={strategy.takeProfitPercent}
                                    label="Take Profit"
                                  />
                                </div>
                                <Input
                                  type="number"
                                  min="0.1"
                                  max="50"
                                  step="0.1"
                                  value={isSelected ? (localStrategy.takeProfitPercent || "") : strategy.takeProfitPercent}
                                  onChange={(e) => {
                                    updateField("takeProfitPercent", e.target.value);
                                  }}
                                  onBlur={(e) => {
                                    saveField("takeProfitPercent", e.target.value);
                                  }}
                                  className="h-8 text-sm"
                                />
                              </div>

                              <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                  <Label className="text-xs">Stop Loss (%)</Label>
                                  <ApplyFieldButton
                                    field="stopLossPercent"
                                    value={strategy.stopLossPercent}
                                    label="Stop Loss"
                                  />
                                </div>
                                <Input
                                  type="number"
                                  min="0.1"
                                  max="50"
                                  step="0.1"
                                  value={isSelected ? (localStrategy.stopLossPercent || "") : strategy.stopLossPercent}
                                  onChange={(e) => {
                                    updateField("stopLossPercent", e.target.value);
                                  }}
                                  onBlur={(e) => {
                                    saveField("stopLossPercent", e.target.value);
                                  }}
                                  className="h-8 text-sm"
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                              <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                  <Label className="text-xs">Leverage</Label>
                                  <ApplyFieldButton
                                    field="leverage"
                                    value={strategy.leverage}
                                    label="Leverage"
                                  />
                                </div>
                                <Select
                                  value={isSelected ? (localStrategy.leverage?.toString() || strategy.leverage.toString()) : strategy.leverage.toString()}
                                  onValueChange={(value) => {
                                    updateField("leverage", parseInt(value));
                                    saveField("leverage", parseInt(value));
                                  }}
                                >
                                  <SelectTrigger className="h-8 text-sm">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {getLeverageOptions(strategy.symbol).map((lev) => (
                                      <SelectItem key={lev} value={lev.toString()}>
                                        {lev}x
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>

                              <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                  <Label className="text-xs">Margin Type</Label>
                                  <ApplyFieldButton
                                    field="marginType"
                                    value={strategy.marginType}
                                    label="Margin Type"
                                  />
                                </div>
                                <Select
                                  value={isSelected ? (localStrategy.marginType || strategy.marginType) : strategy.marginType}
                                  onValueChange={(value) => {
                                    updateField("marginType", value);
                                    saveField("marginType", value);
                                  }}
                                >
                                  <SelectTrigger className="h-8 text-sm">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="isolated">Isolated</SelectItem>
                                    <SelectItem value="cross">Cross</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                            </div>

                            <div className="space-y-2">
                              <div className="flex items-center justify-between">
                                <Label className="text-xs">Min Liquidation Percentile</Label>
                                <ApplyFieldButton
                                  field="minLiquidationPercentile"
                                  value={strategy.minLiquidationPercentile}
                                  label="Min Liquidation Percentile"
                                />
                              </div>
                              <Input
                                type="number"
                                min="0"
                                max="100"
                                value={isSelected ? (localStrategy.minLiquidationPercentile || "") : strategy.minLiquidationPercentile}
                                onChange={(e) => updateField("minLiquidationPercentile", parseInt(e.target.value))}
                                onBlur={(e) => saveField("minLiquidationPercentile", parseInt(e.target.value))}
                                className="h-8 text-sm"
                              />
                            </div>

                            <div className="space-y-2">
                              <div className="flex items-center justify-between">
                                <Label className="text-xs">Base Position Size (% of Wallet Balance)</Label>
                                <ApplyFieldButton
                                  field="basePositionSizePercent"
                                  value={strategy.basePositionSizePercent}
                                  label="Base Position Size"
                                />
                              </div>
                              <Input
                                type="number"
                                min="0.1"
                                max="100"
                                step="0.1"
                                value={isSelected ? (localStrategy.basePositionSizePercent || "") : strategy.basePositionSizePercent}
                                onChange={(e) => updateField("basePositionSizePercent", e.target.value)}
                                onBlur={(e) => saveField("basePositionSizePercent", e.target.value)}
                                className="h-8 text-sm"
                              />
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                              <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                  <Label className="text-xs">DCA Multiplier</Label>
                                  <ApplyFieldButton
                                    field="dcaMultiplier"
                                    value={strategy.dcaMultiplier}
                                    label="DCA Multiplier"
                                  />
                                </div>
                                <Input
                                  type="number"
                                  min="1"
                                  max="5"
                                  step="0.1"
                                  value={isSelected ? (localStrategy.dcaMultiplier || "") : strategy.dcaMultiplier}
                                  onChange={(e) => updateField("dcaMultiplier", e.target.value)}
                                  onBlur={(e) => saveField("dcaMultiplier", e.target.value)}
                                  className="h-8 text-sm"
                                />
                              </div>

                              <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                  <Label className="text-xs">Max Position Size (% of Wallet Balance)</Label>
                                  <ApplyFieldButton
                                    field="maxPositionSizePercent"
                                    value={strategy.maxPositionSizePercent}
                                    label="Max Position Size"
                                  />
                                </div>
                                <Input
                                  type="number"
                                  min="0.1"
                                  max="100"
                                  step="0.1"
                                  value={isSelected ? (localStrategy.maxPositionSizePercent || "") : strategy.maxPositionSizePercent}
                                  onChange={(e) => updateField("maxPositionSizePercent", e.target.value)}
                                  onBlur={(e) => saveField("maxPositionSizePercent", e.target.value)}
                                  className="h-8 text-sm"
                                />
                              </div>
                            </div>

                            <div className="space-y-2">
                              <div className="flex items-center justify-between">
                                <Label className="text-xs">Cooldown Period (seconds)</Label>
                                <ApplyFieldButton
                                  field="cooldownSeconds"
                                  value={strategy.cooldownSeconds}
                                  label="Cooldown Period"
                                  />
                              </div>
                              <Input
                                type="number"
                                min="0"
                                max="3600"
                                value={isSelected ? (localStrategy.cooldownSeconds || "") : strategy.cooldownSeconds}
                                onChange={(e) => updateField("cooldownSeconds", parseInt(e.target.value))}
                                onBlur={(e) => saveField("cooldownSeconds", parseInt(e.target.value))}
                                className="h-8 text-sm"
                              />
                            </div>

                            <Separator />

                            {/* Per-side strategy configuration */}
                            <div className="space-y-3">
                              <Label className="text-sm font-medium">Strategy Mode</Label>
                              <div className="grid grid-cols-2 gap-3">
                                <div className="space-y-1.5">
                                  <div className="flex items-center gap-1">
                                    <Label className="text-xs text-muted-foreground">After LONG liq</Label>
                                    <ApplyFieldButton
                                      field="longLiquidationStrategy"
                                      value={strategy.longLiquidationStrategy || "reversal"}
                                      label="Long Liq Strategy"
                                    />
                                  </div>
                                  <Select
                                    value={isSelected ? (localStrategy.longLiquidationStrategy || strategy.longLiquidationStrategy || "reversal") : (strategy.longLiquidationStrategy || "reversal")}
                                    onValueChange={(value) => {
                                      updateField("longLiquidationStrategy", value);
                                      saveField("longLiquidationStrategy", value);
                                    }}
                                  >
                                    <SelectTrigger className="h-8 text-xs">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="reversal">Reversal (go LONG ↑)</SelectItem>
                                      <SelectItem value="continuation">Continuation (SHORT ↓)</SelectItem>
                                    </SelectContent>
                                  </Select>
                                  <p className="text-[10px] text-muted-foreground">When price falling</p>
                                </div>
                                <div className="space-y-1.5">
                                  <div className="flex items-center gap-1">
                                    <Label className="text-xs text-muted-foreground">After SHORT liq</Label>
                                    <ApplyFieldButton
                                      field="shortLiquidationStrategy"
                                      value={strategy.shortLiquidationStrategy || "reversal"}
                                      label="Short Liq Strategy"
                                    />
                                  </div>
                                  <Select
                                    value={isSelected ? (localStrategy.shortLiquidationStrategy || strategy.shortLiquidationStrategy || "reversal") : (strategy.shortLiquidationStrategy || "reversal")}
                                    onValueChange={(value) => {
                                      updateField("shortLiquidationStrategy", value);
                                      saveField("shortLiquidationStrategy", value);
                                    }}
                                  >
                                    <SelectTrigger className="h-8 text-xs">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="reversal">Reversal (go SHORT ↓)</SelectItem>
                                      <SelectItem value="continuation">Continuation (LONG ↑)</SelectItem>
                                    </SelectContent>
                                  </Select>
                                  <p className="text-[10px] text-muted-foreground">When price rising</p>
                                </div>
                              </div>

                              {/* Per-side position sizing */}
                              <div className="mt-3 pt-3 border-t border-muted">
                                <Label className="text-xs text-muted-foreground mb-2 block">Position Size Override (optional)</Label>
                                <div className="grid grid-cols-2 gap-3">
                                  <div className="space-y-1">
                                    <div className="flex items-center gap-1">
                                      <Label className="text-xs text-muted-foreground">LONG Position %</Label>
                                      <ApplyFieldButton
                                        field="longBasePositionSizePercent"
                                        value={strategy.longBasePositionSizePercent || ""}
                                        label="Long Position Size"
                                      />
                                    </div>
                                    <Input
                                      type="number"
                                      step="0.1"
                                      min="0"
                                      placeholder={strategy.basePositionSizePercent || "Use default"}
                                      value={isSelected ? (localStrategy.longBasePositionSizePercent || "") : (strategy.longBasePositionSizePercent || "")}
                                      onChange={(e) => updateField("longBasePositionSizePercent", e.target.value || null)}
                                      onBlur={(e) => saveField("longBasePositionSizePercent", e.target.value || null)}
                                      className="h-8 text-sm"
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <div className="flex items-center gap-1">
                                      <Label className="text-xs text-muted-foreground">SHORT Position %</Label>
                                      <ApplyFieldButton
                                        field="shortBasePositionSizePercent"
                                        value={strategy.shortBasePositionSizePercent || ""}
                                        label="Short Position Size"
                                      />
                                    </div>
                                    <Input
                                      type="number"
                                      step="0.1"
                                      min="0"
                                      placeholder={strategy.basePositionSizePercent || "Use default"}
                                      value={isSelected ? (localStrategy.shortBasePositionSizePercent || "") : (strategy.shortBasePositionSizePercent || "")}
                                      onChange={(e) => updateField("shortBasePositionSizePercent", e.target.value || null)}
                                      onBlur={(e) => saveField("shortBasePositionSizePercent", e.target.value || null)}
                                      className="h-8 text-sm"
                                    />
                                  </div>
                                </div>
                                <p className="text-[10px] text-muted-foreground mt-1">Leave empty to use default Base Position %</p>
                              </div>
                            </div>

                            <Separator />

                            <Button
                              onClick={() => applyToAllMutation.mutate()}
                              disabled={applyToAllMutation.isPending || enabledAssets.length === 0 || !isSelected}
                              className="w-full h-8 text-xs"
                              variant="secondary"
                              size="sm"
                            >
                              {applyToAllMutation.isPending ? (
                                <>
                                  <RefreshCw className="w-3 h-3 mr-2 animate-spin" />
                                  Applying...
                                </>
                              ) : (
                                <>
                                  <Save className="w-3 h-3 mr-2" />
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

      {/* Saved Configurations - Collapsible */}
      <Collapsible>
        <Card>
          <CollapsibleTrigger asChild>
            <CardHeader className="cursor-pointer hover:bg-zinc-800/30 transition-colors">
              <CardTitle className="flex items-center justify-between">
                <span>Saved Configurations</span>
                <div className="flex items-center gap-2">
                  {savedConfigs.length > 0 && (
                    <Badge variant="secondary" className="text-xs">
                      {savedConfigs.length}
                    </Badge>
                  )}
                  <ChevronDown className="h-4 w-4 text-muted-foreground" />
                </div>
              </CardTitle>
              <CardDescription>
                Save and load trading configurations
              </CardDescription>
            </CardHeader>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <CardContent className="space-y-4 pt-0">
              <Button
                onClick={onSaveClick}
                disabled={!selectedCredentialId}
                className="w-full"
              >
                <Save className="h-4 w-4 mr-2" />
                Save Current Configuration
              </Button>
              {!selectedCredentialId && (
                <p className="text-xs text-zinc-500">
                  Please select a credential from the dropdown to save its configuration
                </p>
              )}

              {savedConfigs.length > 0 && (
                <>
                  <Separator />
                  <div className="space-y-2">
                    {savedConfigs.map((config) => (
                      <div
                        key={config.id}
                        className="flex items-center justify-between p-2 border border-zinc-300 dark:border-zinc-800 rounded-lg"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-sm text-zinc-950 dark:text-zinc-200 truncate">
                              {config.name}
                            </span>
                            <span className="text-xs text-zinc-500 flex-shrink-0">
                              {new Date(config.createdAt).toLocaleDateString()}
                            </span>
                          </div>
                          {config.description && (
                            <div className="text-xs text-zinc-600 dark:text-zinc-500 truncate">
                              {config.description}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1 ml-2">
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => onViewClick?.(config)}
                                  className="h-7 w-7 text-zinc-400 hover:text-zinc-200"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent><p className="text-xs">View</p></TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => onLoadClick?.(config)}
                                  disabled={!selectedCredentialId}
                                  className="h-7 w-7 text-zinc-400 hover:text-zinc-200"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent><p className="text-xs">Load</p></TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => onDeleteClick?.(config.id, config.name)}
                                  className="h-7 w-7 text-zinc-400 hover:text-red-400"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent><p className="text-xs">Delete</p></TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>
    </div>
  );
}

// Component to display historical behavior for a single asset
function AssetBehaviorStats({
  symbol,
  minPercentile,
  threshold,
  longStrategy,
  shortStrategy
}: {
  symbol: string;
  minPercentile: number;
  threshold: string;
  longStrategy: string;
  shortStrategy: string;
}) {
  // Read the time filter from synced preferences (shared with Stats page)
  const [daysBack] = useSyncedPreference('momentumDaysBack', 0);

  const { data, isLoading } = useQuery({
    queryKey: ["asset-behavior", symbol, minPercentile, threshold, daysBack],
    queryFn: async () => {
      const params = new URLSearchParams({
        minPercentile: minPercentile.toString(),
        threshold: threshold
      });
      if (daysBack > 0) {
        params.append('daysBack', daysBack.toString());
      }
      const res = await fetch(`/api/liquidations/asset-behavior/${symbol}?${params}`);
      if (!res.ok) throw new Error("Failed to fetch behavior data");
      return res.json();
    },
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
    gcTime: 10 * 60 * 1000,
  });

  if (isLoading) {
    return (
      <div className="text-[9px] text-muted-foreground text-center py-1">
        Loading...
      </div>
    );
  }

  if (!data || data.samplesAnalyzed === 0) {
    return (
      <div className="text-[9px] text-muted-foreground text-center py-1">
        No data for these settings
      </div>
    );
  }

  const shortRevPct = parseFloat(data.shortLiquidations.reversalPercent) || 0;
  const shortContPct = parseFloat(data.shortLiquidations.continuationPercent) || 0;
  const longRevPct = parseFloat(data.longLiquidations.reversalPercent) || 0;
  const longContPct = parseFloat(data.longLiquidations.continuationPercent) || 0;

  // Determine if user's strategy matches the dominant historical behavior
  const longDominant = longRevPct > longContPct ? "reversal" : "continuation";
  const shortDominant = shortRevPct > shortContPct ? "reversal" : "continuation";
  const longMatches = longStrategy === longDominant;
  const shortMatches = shortStrategy === shortDominant;

  // Format time range for display
  const timeRangeText = daysBack > 0
    ? daysBack === 1 ? '24h' : `${daysBack}d`
    : 'all time';

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[9px] text-muted-foreground">
        <span>Top {100 - minPercentile}% | ≥{threshold}% | {timeRangeText}</span>
        <span>{data.samplesAnalyzed} samples</span>
      </div>

      {/* Compact two-row layout for LONG and SHORT */}
      <div className="space-y-0.5">
        {/* After LONG liquidation */}
        <div className="flex items-center gap-1">
          <span className="text-[9px] text-muted-foreground w-6">L:</span>
          {data.longLiquidations.total > 0 ? (
            <>
              <div className="flex-1 h-3.5 rounded overflow-hidden flex bg-zinc-800">
                <div
                  className={`h-full flex items-center justify-center transition-all ${
                    longStrategy === "reversal" ? "bg-cyan-500" : "bg-cyan-500/40"
                  }`}
                  style={{ width: `${longRevPct}%` }}
                >
                  {longRevPct >= 20 && (
                    <span className={`text-[8px] font-bold ${longStrategy === "reversal" ? "text-zinc-900" : "text-zinc-300"}`}>
                      {longRevPct.toFixed(0)}%
                    </span>
                  )}
                </div>
                <div
                  className={`h-full flex items-center justify-center transition-all ${
                    longStrategy === "continuation" ? "bg-amber-500" : "bg-amber-500/40"
                  }`}
                  style={{ width: `${longContPct}%` }}
                >
                  {longContPct >= 20 && (
                    <span className={`text-[8px] font-bold ${longStrategy === "continuation" ? "text-zinc-900" : "text-zinc-300"}`}>
                      {longContPct.toFixed(0)}%
                    </span>
                  )}
                </div>
              </div>
              {longMatches ? (
                <span className="text-green-500 text-[10px]" title="Matches historical">✓</span>
              ) : (
                <span className="text-amber-500 text-[10px]" title="Differs from historical">!</span>
              )}
              <span className="text-[8px] text-zinc-600 w-6 text-right">({data.longLiquidations.total})</span>
            </>
          ) : (
            <div className="flex-1 h-3.5 rounded bg-zinc-800 flex items-center justify-center">
              <span className="text-[8px] text-zinc-600">—</span>
            </div>
          )}
        </div>

        {/* After SHORT liquidation */}
        <div className="flex items-center gap-1">
          <span className="text-[9px] text-muted-foreground w-6">S:</span>
          {data.shortLiquidations.total > 0 ? (
            <>
              <div className="flex-1 h-3.5 rounded overflow-hidden flex bg-zinc-800">
                <div
                  className={`h-full flex items-center justify-center transition-all ${
                    shortStrategy === "reversal" ? "bg-cyan-500" : "bg-cyan-500/40"
                  }`}
                  style={{ width: `${shortRevPct}%` }}
                >
                  {shortRevPct >= 20 && (
                    <span className={`text-[8px] font-bold ${shortStrategy === "reversal" ? "text-zinc-900" : "text-zinc-300"}`}>
                      {shortRevPct.toFixed(0)}%
                    </span>
                  )}
                </div>
                <div
                  className={`h-full flex items-center justify-center transition-all ${
                    shortStrategy === "continuation" ? "bg-amber-500" : "bg-amber-500/40"
                  }`}
                  style={{ width: `${shortContPct}%` }}
                >
                  {shortContPct >= 20 && (
                    <span className={`text-[8px] font-bold ${shortStrategy === "continuation" ? "text-zinc-900" : "text-zinc-300"}`}>
                      {shortContPct.toFixed(0)}%
                    </span>
                  )}
                </div>
              </div>
              {shortMatches ? (
                <span className="text-green-500 text-[10px]" title="Matches historical">✓</span>
              ) : (
                <span className="text-amber-500 text-[10px]" title="Differs from historical">!</span>
              )}
              <span className="text-[8px] text-zinc-600 w-6 text-right">({data.shortLiquidations.total})</span>
            </>
          ) : (
            <div className="flex-1 h-3.5 rounded bg-zinc-800 flex items-center justify-center">
              <span className="text-[8px] text-zinc-600">—</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
