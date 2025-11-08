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
import { Settings2, Save, RefreshCw, Copy } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useCredentialContext } from "@/lib/credential-context";
import { AssetSelector } from "@/components/AssetSelector";

interface TradingConfig {
  id: string;
  enabled: boolean;
  hedgeModeEnabled: boolean;
  maxConcurrentPositions: number;
  maxCapitalPerAssetPercent: string;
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

export function StrategyConfig() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [selectedSymbol, setSelectedSymbol] = useState<string>("");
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
  }, [displayStrategy?.id, selectedSymbol]);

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
      queryClient.invalidateQueries({ queryKey: ["trading-strategies"] });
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
      return { promises: await Promise.all(promises), label };
    },
    onSuccess: (data) => {
      toast({
        title: "Field Applied to All Assets",
        description: `${data.label} applied to ${enabledAssets.length} enabled asset(s)`,
      });
      queryClient.invalidateQueries({ queryKey: ["trading-strategies"] });
      setApplyingField(null);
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
          <p className="text-xs text-zinc-400">
            Settings on this page are specific to this credential
          </p>
        </div>
      )}

      {/* Asset Selection */}
      <AssetSelector />

      <div className="grid gap-6 md:grid-cols-2">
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
        <CardContent className="space-y-4">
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
            <Label htmlFor="max-capital">Max Capital Per Asset (% of Balance)</Label>
            <Input
              id="max-capital"
              type="number"
              min="0.1"
              max="100"
              step="0.1"
              value={localGlobalConfig?.maxCapitalPerAssetPercent ?? ""}
              onChange={(e) => updateGlobalField("maxCapitalPerAssetPercent", e.target.value)}
              onBlur={(e) => saveGlobalField("maxCapitalPerAssetPercent", e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Maximum percentage of available balance allocated per asset
            </p>
          </div>

        </CardContent>
      </Card>

      {/* Asset Strategy Configuration */}
      <Card>
        <CardHeader>
          <CardTitle>Asset Strategy</CardTitle>
          <CardDescription>
            Configure trading strategy for specific assets
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Select Asset</Label>
            <Select value={selectedSymbol} onValueChange={setSelectedSymbol}>
              <SelectTrigger>
                <SelectValue placeholder="Choose an asset" />
              </SelectTrigger>
              <SelectContent>
                {enabledAssets.map((symbol) => (
                  <SelectItem key={symbol} value={symbol}>
                    {symbol}
                    {strategies.find((s) => s.symbol === symbol)?.enabled && (
                      <Badge variant="default" className="ml-2">Active</Badge>
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {displayStrategy ? (
            <>
              <Separator />

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>Take Profit (%)</Label>
                    <ApplyFieldButton
                      field="takeProfitPercent"
                      value={localStrategy.takeProfitPercent}
                      label="Take Profit"
                    />
                  </div>
                  <Input
                    type="number"
                    min="0.1"
                    max="50"
                    step="0.1"
                    value={localStrategy.takeProfitPercent || ""}
                    onChange={(e) => updateField("takeProfitPercent", e.target.value)}
                    onBlur={(e) => saveField("takeProfitPercent", e.target.value)}
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>Stop Loss (%)</Label>
                    <ApplyFieldButton
                      field="stopLossPercent"
                      value={localStrategy.stopLossPercent}
                      label="Stop Loss"
                    />
                  </div>
                  <Input
                    type="number"
                    min="0.1"
                    max="50"
                    step="0.1"
                    value={localStrategy.stopLossPercent || ""}
                    onChange={(e) => updateField("stopLossPercent", e.target.value)}
                    onBlur={(e) => saveField("stopLossPercent", e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>Leverage</Label>
                    <ApplyFieldButton
                      field="leverage"
                      value={localStrategy.leverage}
                      label="Leverage"
                    />
                  </div>
                  <Select
                    value={localStrategy.leverage?.toString() || "5"}
                    onValueChange={(value) => {
                      updateField("leverage", parseInt(value));
                      saveField("leverage", parseInt(value));
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[1, 2, 3, 5, 10, 15, 20].map((lev) => (
                        <SelectItem key={lev} value={lev.toString()}>
                          {lev}x
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>Margin Type</Label>
                    <ApplyFieldButton
                      field="marginType"
                      value={localStrategy.marginType}
                      label="Margin Type"
                    />
                  </div>
                  <Select
                    value={localStrategy.marginType || "isolated"}
                    onValueChange={(value) => {
                      updateField("marginType", value);
                      saveField("marginType", value);
                    }}
                  >
                    <SelectTrigger>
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
                  <Label>Min Liquidation Percentile</Label>
                  <ApplyFieldButton
                    field="minLiquidationPercentile"
                    value={localStrategy.minLiquidationPercentile}
                    label="Min Liquidation Percentile"
                  />
                </div>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  value={localStrategy.minLiquidationPercentile || ""}
                  onChange={(e) => updateField("minLiquidationPercentile", parseInt(e.target.value))}
                  onBlur={(e) => saveField("minLiquidationPercentile", parseInt(e.target.value))}
                />
                <p className="text-xs text-muted-foreground">
                  Only trade on liquidations above this percentile
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Base Position Size (% of Balance)</Label>
                  <ApplyFieldButton
                    field="basePositionSizePercent"
                    value={localStrategy.basePositionSizePercent}
                    label="Base Position Size"
                  />
                </div>
                <Input
                  type="number"
                  min="0.1"
                  max="100"
                  step="0.1"
                  value={localStrategy.basePositionSizePercent || ""}
                  onChange={(e) => updateField("basePositionSizePercent", e.target.value)}
                  onBlur={(e) => saveField("basePositionSizePercent", e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Percentage of available margin balance per trade
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>DCA Multiplier</Label>
                    <ApplyFieldButton
                      field="dcaMultiplier"
                      value={localStrategy.dcaMultiplier}
                      label="DCA Multiplier"
                    />
                  </div>
                  <Input
                    type="number"
                    min="1"
                    max="5"
                    step="0.1"
                    value={localStrategy.dcaMultiplier || ""}
                    onChange={(e) => updateField("dcaMultiplier", e.target.value)}
                    onBlur={(e) => saveField("dcaMultiplier", e.target.value)}
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>Max Position Size (% of Balance)</Label>
                    <ApplyFieldButton
                      field="maxPositionSizePercent"
                      value={localStrategy.maxPositionSizePercent}
                      label="Max Position Size"
                    />
                  </div>
                  <Input
                    type="number"
                    min="0.1"
                    max="100"
                    step="0.1"
                    value={localStrategy.maxPositionSizePercent || ""}
                    onChange={(e) => updateField("maxPositionSizePercent", e.target.value)}
                    onBlur={(e) => saveField("maxPositionSizePercent", e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Cooldown Period (seconds)</Label>
                  <ApplyFieldButton
                    field="cooldownSeconds"
                    value={localStrategy.cooldownSeconds}
                    label="Cooldown Period"
                  />
                </div>
                <Input
                  type="number"
                  min="0"
                  max="3600"
                  value={localStrategy.cooldownSeconds || ""}
                  onChange={(e) => updateField("cooldownSeconds", parseInt(e.target.value))}
                  onBlur={(e) => saveField("cooldownSeconds", parseInt(e.target.value))}
                />
                <p className="text-xs text-muted-foreground">
                  Time to wait between trades for this asset
                </p>
              </div>

              <Separator className="my-4" />

              <Button
                onClick={() => applyToAllMutation.mutate()}
                disabled={applyToAllMutation.isPending || enabledAssets.length === 0}
                className="w-full"
                variant="secondary"
              >
                {applyToAllMutation.isPending ? (
                  <>
                    <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                    Applying...
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4 mr-2" />
                    Apply to All Enabled Assets ({enabledAssets.length})
                  </>
                )}
              </Button>
              <p className="text-xs text-muted-foreground text-center mt-2">
                This will apply the current settings to all {enabledAssets.length} enabled asset(s)
              </p>
            </>
          ) : (
            <div className="text-center py-8 text-muted-foreground">
              Select an asset to configure its strategy
            </div>
          )}
        </CardContent>
      </Card>

      {/* Strategy Summary */}
      <Card className="md:col-span-2">
        <CardHeader>
          <CardTitle>Active Strategies</CardTitle>
          <CardDescription>
            {strategies.filter((s) => s.enabled).length} of {strategies.length} assets have active strategies
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {strategies
              .filter((s) => s.enabled)
              .map((strategy) => (
                <Card key={strategy.symbol} className="border-primary/20">
                  <CardContent className="pt-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">{strategy.symbol}</span>
                      <Badge>{strategy.leverage}x</Badge>
                    </div>
                    <div className="text-sm text-muted-foreground space-y-1">
                      <div>TP: {strategy.takeProfitPercent}% / SL: {strategy.stopLossPercent}%</div>
                      <div>Base: {strategy.basePositionSizePercent}% of balance</div>
                      <div>Max: {strategy.maxPositionSizePercent}% of balance</div>
                    </div>
                  </CardContent>
                </Card>
              ))}
          </div>
          {strategies.filter((s) => s.enabled).length === 0 && (
            <div className="text-center py-8 text-muted-foreground">
              No active strategies configured
            </div>
          )}
        </CardContent>
      </Card>
      </div>
    </div>
  );
}
