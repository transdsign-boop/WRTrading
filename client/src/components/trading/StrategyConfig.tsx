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
    onSuccess: () => {
      toast({ title: "Config Updated", description: "Global trading config saved" });
      queryClient.invalidateQueries({ queryKey: ["trading-config", selectedCredentialId] });
    },
  });

  // Mutation for truly global settings (applies to ALL credentials)
  const updateGlobalSettingsMutation = useMutation({
    mutationFn: async (config: { entryDelayMinutes?: number; maxConcurrentPositions?: number; maxCapitalPerAssetPercent?: string }) => {
      const res = await fetch("/api/trading/config/global", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config),
      });
      if (!res.ok) throw new Error("Failed to update global settings");
      return res.json();
    },
    onSuccess: (data) => {
      toast({
        title: "Global Settings Updated",
        description: `Applied to ${data.credentialsUpdated} credential(s)`
      });
      // Invalidate all trading configs since this affects all credentials
      queryClient.invalidateQueries({ queryKey: ["trading-config"] });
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

  const applyGlobalTpSlMutation = useMutation({
    mutationFn: async ({ globalTakeProfitPercent, globalStopLossPercent, applyToAllAccounts }: {
      globalTakeProfitPercent?: number;
      globalStopLossPercent?: number;
      applyToAllAccounts: boolean;
    }) => {
      const res = await fetch("/api/trading/config/apply-global-tpsl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          credentialId: selectedCredentialId,
          globalTakeProfitPercent,
          globalStopLossPercent,
          applyToAllAccounts,
        }),
      });
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.message || "Failed to apply global TP/SL");
      }
      return res.json();
    },
    onSuccess: async (data) => {
      toast({
        title: "Global TP/SL Applied",
        description: `Updated ${data.updatedCount} strategies across ${data.changedSymbols.length} symbols`,
      });

      // Clear the global TP/SL input fields
      setLocalGlobalConfig((prev) => ({
        ...prev,
        globalTakeProfitPercent: "",
        globalStopLossPercent: "",
      }));

      // Invalidate and refetch all strategy queries
      await queryClient.invalidateQueries({ queryKey: ["trading-strategies"] });
      await queryClient.invalidateQueries({ queryKey: ["trading-config"] });

      // Force refetch the current credential's strategies
      await queryClient.refetchQueries({
        queryKey: ["trading-strategies", selectedCredentialId],
        type: 'active'
      });
      onConfigModified?.();
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error.message || "Failed to apply global TP/SL",
        variant: "destructive",
      });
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
    // Use global endpoint for truly global settings
    if (field === "entryDelayMinutes" || field === "maxConcurrentPositions" || field === "maxCapitalPerAssetPercent") {
      updateGlobalSettingsMutation.mutate({ [field]: value });
    } else {
      updateGlobalMutation.mutate({ [field]: value });
    }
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
            System-wide trading parameters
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
              <p className="text-xs text-muted-foreground">
                Applies to ALL credentials
              </p>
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
              <Label htmlFor="max-capital">Max Capital Per Asset (%)</Label>
              <p className="text-xs text-muted-foreground">
                Applies to ALL credentials
              </p>
              <Input
                id="max-capital"
                type="number"
                min="1"
                max="100"
                step="0.1"
                value={localGlobalConfig?.maxCapitalPerAssetPercent ?? ""}
                onChange={(e) => updateGlobalField("maxCapitalPerAssetPercent", e.target.value)}
                onBlur={(e) => saveGlobalField("maxCapitalPerAssetPercent", e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="entry-delay">Entry Delay (minutes)</Label>
              <p className="text-xs text-muted-foreground">
                Wait time before entry (applies to ALL credentials)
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

          <Separator className="my-6" />

          <div className="space-y-4">
            <div>
              <h4 className="text-sm font-semibold mb-3">Global Take Profit & Stop Loss</h4>
              <p className="text-xs text-muted-foreground mb-4">
                Update TP/SL across ALL accounts and active strategies simultaneously. Changes apply to all existing positions immediately.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="global-tp">Global Take Profit (%)</Label>
                <Input
                  id="global-tp"
                  type="number"
                  step="0.1"
                  min="0.1"
                  placeholder="e.g., 2.5"
                  value={localGlobalConfig?.globalTakeProfitPercent ?? ""}
                  onChange={(e) => updateGlobalField("globalTakeProfitPercent", e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="global-sl">Global Stop Loss (%)</Label>
                <Input
                  id="global-sl"
                  type="number"
                  step="0.1"
                  min="0.1"
                  placeholder="e.g., 1.5"
                  value={localGlobalConfig?.globalStopLossPercent ?? ""}
                  onChange={(e) => updateGlobalField("globalStopLossPercent", e.target.value)}
                />
              </div>
            </div>

            <Button
              onClick={() => {
                const tp = localGlobalConfig.globalTakeProfitPercent
                  ? parseFloat(localGlobalConfig.globalTakeProfitPercent)
                  : undefined;
                const sl = localGlobalConfig.globalStopLossPercent
                  ? parseFloat(localGlobalConfig.globalStopLossPercent)
                  : undefined;

                if (!tp && !sl) {
                  toast({
                    title: "Error",
                    description: "Please enter at least one value (TP or SL)",
                    variant: "destructive",
                  });
                  return;
                }

                applyGlobalTpSlMutation.mutate({
                  globalTakeProfitPercent: tp,
                  globalStopLossPercent: sl,
                  applyToAllAccounts: true,
                });
              }}
              disabled={applyGlobalTpSlMutation.isPending}
              className="w-full sm:w-auto"
            >
              {applyGlobalTpSlMutation.isPending && (
                <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
              )}
              Apply to ALL Accounts
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Saved Configurations */}
      <Card>
        <CardHeader>
          <CardTitle>Saved Configurations</CardTitle>
          <CardDescription>
            Save and load trading configurations
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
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

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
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
                        <CardContent className="pt-4 space-y-2 cursor-pointer hover:bg-zinc-800/30 transition-colors">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold">{strategy.symbol}</span>
                            <div className="flex items-center gap-2">
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 w-6 p-0 hover:bg-red-500/20 hover:text-red-500"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  deleteStrategyMutation.mutate(strategy.symbol);
                                }}
                                disabled={deleteStrategyMutation.isPending}
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                              <Badge>{strategy.leverage}x</Badge>
                              {isExpanded ? (
                                <ChevronUp className="h-4 w-4 text-muted-foreground" />
                              ) : (
                                <ChevronDown className="h-4 w-4 text-muted-foreground" />
                              )}
                            </div>
                          </div>
                          <div className="text-sm text-muted-foreground space-y-1">
                            <div>TP: {strategy.takeProfitPercent}% / SL: {strategy.stopLossPercent}%</div>
                            <div>Base: {strategy.basePositionSizePercent}% of wallet balance</div>
                            <div>Max: {strategy.maxPositionSizePercent}% of wallet balance</div>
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
                                  <div className="flex items-center gap-1">
                                    <Label className="text-xs">Leverage</Label>
                                    {leverageBrackets[strategy.symbol] && (
                                      <Badge variant="outline" className="text-[10px] px-1 py-0">
                                        Max: {leverageBrackets[strategy.symbol]}x
                                      </Badge>
                                    )}
                                  </div>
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
    </div>
  );
}
