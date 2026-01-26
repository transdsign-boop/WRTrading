import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { Eye, EyeOff, Loader2, Trash2, CheckCircle, XCircle, RefreshCw, Info, AlertTriangle, Plus } from "lucide-react";

interface BybitCredential {
  id: string;
  name: string;
  apiKeyPreview: string;
  demo: boolean;
  testnet: boolean;
  isActive: boolean;
  createdAt: string;
}

interface BybitMirrorConfig {
  id: string;
  bybitCredentialId: string;
  enabled: boolean;
  positionSizeMultiplier: string;
  fixedSlPercent: string;
  leverage: number;
}

interface BybitAccountInfo {
  totalWalletBalance: string;
  totalAvailableBalance: string;
  totalUnrealisedPnl: string;
}

interface BybitPosition {
  symbol: string;
  side: "LONG" | "SHORT";
  size: string;
  entryPrice: string;
  markPrice: string;
  unrealizedPnl: string;
  leverage: string;
  takeProfit: string;
  stopLoss: string;
}

interface MirrorLogEntry {
  id: string;
  timestamp: string;
  type: "info" | "success" | "warning" | "error";
  action: string;
  details: string;
}

interface MirrorStatus {
  bybitCredentialId: string;
  credentialName: string;
  enabled: boolean;
  connected: boolean;
  configEnabled?: boolean;
  clientConnected?: boolean;
  demo: boolean;
  positionSizeMultiplier?: string;
  fixedSlPercent?: string;
}

export function BybitMirrorSettings() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Selected credential state
  const [selectedCredentialId, setSelectedCredentialId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);

  // Form state for new credential
  const [newName, setNewName] = useState("Bybit Account");
  const [newApiKey, setNewApiKey] = useState("");
  const [newApiSecret, setNewApiSecret] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [showApiSecret, setShowApiSecret] = useState(false);

  // Settings state for selected credential
  const [fixedSlPercent, setFixedSlPercent] = useState("20");
  const [leverage, setLeverage] = useState("1");

  // Fetch all credentials
  const { data: credentials, isLoading: credentialsLoading } = useQuery<BybitCredential[]>({
    queryKey: ["bybit-credentials"],
    queryFn: async () => {
      const response = await fetch("/api/bybit/credentials");
      if (!response.ok) throw new Error("Failed to fetch credentials");
      const data = await response.json();
      return Array.isArray(data) ? data : data ? [data] : [];
    },
  });

  // Auto-select first credential
  useEffect(() => {
    if (credentials && credentials.length > 0 && !selectedCredentialId) {
      setSelectedCredentialId(credentials[0].id);
    }
  }, [credentials, selectedCredentialId]);

  const selectedCredential = credentials?.find(c => c.id === selectedCredentialId);

  // Fetch mirror config for selected credential
  const { data: mirrorConfig, isLoading: configLoading } = useQuery<BybitMirrorConfig>({
    queryKey: ["bybit-mirror-config", selectedCredentialId],
    queryFn: async () => {
      const response = await fetch(`/api/bybit/mirror-config/${selectedCredentialId}`);
      if (!response.ok) throw new Error("Failed to fetch config");
      const data = await response.json();
      setFixedSlPercent(data.fixedSlPercent || "20");
      setLeverage(String(data.leverage || 1));
      return data;
    },
    enabled: !!selectedCredentialId,
  });

  // Fetch account info for selected credential
  const { data: accountInfo, isLoading: accountLoading, refetch: refetchAccount } = useQuery<BybitAccountInfo>({
    queryKey: ["bybit-account", selectedCredentialId],
    queryFn: async () => {
      const response = await fetch(`/api/bybit/account/${selectedCredentialId}`);
      if (!response.ok) throw new Error("Failed to fetch account");
      return response.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 30000,
  });

  // Fetch open positions for selected credential
  const { data: bybitPositions, isLoading: positionsLoading, refetch: refetchPositions } = useQuery<BybitPosition[]>({
    queryKey: ["bybit-positions", selectedCredentialId],
    queryFn: async () => {
      const response = await fetch(`/api/bybit/positions/${selectedCredentialId}`);
      if (!response.ok) throw new Error("Failed to fetch positions");
      return response.json();
    },
    enabled: !!selectedCredentialId && !!mirrorConfig?.enabled,
    refetchInterval: 10000, // Refresh every 10 seconds for live PnL
  });

  // Fetch mirror status for selected credential
  const { data: mirrorStatus } = useQuery<MirrorStatus>({
    queryKey: ["bybit-mirror-status", selectedCredentialId],
    queryFn: async () => {
      const response = await fetch(`/api/bybit/mirror-status/${selectedCredentialId}`);
      if (!response.ok) throw new Error("Failed to fetch status");
      return response.json();
    },
    enabled: !!selectedCredentialId && !!mirrorConfig?.enabled,
    refetchInterval: 5000,
  });

  // Fetch mirror logs for selected credential
  const { data: mirrorLogs, refetch: refetchLogs } = useQuery<MirrorLogEntry[]>({
    queryKey: ["bybit-mirror-logs", selectedCredentialId],
    queryFn: async () => {
      const response = await fetch(`/api/bybit/mirror-logs/${selectedCredentialId}?limit=50`);
      if (!response.ok) throw new Error("Failed to fetch logs");
      return response.json();
    },
    enabled: !!selectedCredentialId && !!mirrorConfig?.enabled,
    refetchInterval: 5000,
  });

  // Test connection mutation
  const testConnectionMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/bybit/test-connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: newApiKey, apiSecret: newApiSecret, demo: true }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({ message: `Server error (${response.status})` }));
        throw new Error(error.message || "Connection failed");
      }
      return response.json();
    },
    onSuccess: (data) => {
      toast({
        title: "Connection Successful",
        description: `Balance: $${parseFloat(data.balance).toFixed(2)} USDT`,
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Connection Failed",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Create new credential mutation
  const createCredentialMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/bybit/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newName,
          apiKey: newApiKey,
          apiSecret: newApiSecret,
          demo: true
        }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({ message: `Server error (${response.status})` }));
        throw new Error(error.message || "Failed to save credentials");
      }
      return response.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["bybit-credentials"] });
      setNewName("Bybit Account");
      setNewApiKey("");
      setNewApiSecret("");
      setShowAddForm(false);
      if (data.id) {
        setSelectedCredentialId(data.id);
      }
      toast({
        title: "Credentials Saved",
        description: "Bybit API credentials have been saved successfully.",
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

  // Delete credential mutation
  const deleteCredentialMutation = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/bybit/credentials/${id}`, { method: "DELETE" });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to delete credentials");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bybit-credentials"] });
      if (credentials && credentials.length > 1) {
        const remaining = credentials.filter(c => c.id !== selectedCredentialId);
        setSelectedCredentialId(remaining[0]?.id || null);
      } else {
        setSelectedCredentialId(null);
      }
      toast({
        title: "Credentials Deleted",
        description: "Bybit API credentials have been removed.",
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

  // Update mirror config mutation
  const updateConfigMutation = useMutation({
    mutationFn: async (config: { enabled?: boolean; positionSizeMultiplier?: string; fixedSlPercent?: string }) => {
      const response = await fetch(`/api/bybit/mirror-config/${selectedCredentialId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to update config");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bybit-mirror-config", selectedCredentialId] });
      toast({
        title: "Settings Updated",
        description: "Mirror configuration has been updated.",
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

  // Clear logs mutation
  const clearLogsMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch(`/api/bybit/mirror-logs/${selectedCredentialId}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Failed to clear logs");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bybit-mirror-logs", selectedCredentialId] });
    },
  });

  // Sync existing positions mutation
  const syncPositionsMutation = useMutation({
    mutationFn: async (force: boolean = false) => {
      const response = await fetch(`/api/bybit/sync-positions/${selectedCredentialId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({ message: `Server error: ${response.status}` }));
        throw new Error(error.message || "Failed to sync positions");
      }
      return response.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["bybit-mirror-logs", selectedCredentialId] });
      toast({
        title: "Positions Synced",
        description: data.message || `Synced ${data.synced} positions to Bybit`,
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Sync Failed",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Reset mirror records mutation
  const resetMirrorMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch(`/api/bybit/mirror-positions/${selectedCredentialId}`, { method: "DELETE" });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to reset mirror records");
      }
      return response.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["bybit-mirror-logs", selectedCredentialId] });
      toast({
        title: "Mirror Reset",
        description: data.message,
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Reset Failed",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Reconnect/reinitialize mutation
  const reconnectMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch(`/api/bybit/reinitialize/${selectedCredentialId}`, { method: "POST" });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to reconnect");
      }
      return response.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["bybit-mirror-status", selectedCredentialId] });
      queryClient.invalidateQueries({ queryKey: ["bybit-mirror-logs", selectedCredentialId] });
      queryClient.invalidateQueries({ queryKey: ["bybit-account", selectedCredentialId] });
      toast({
        title: data.status?.connected ? "Reconnected" : "Reconnection Failed",
        description: data.status?.connected
          ? "Bybit mirror service is now connected"
          : "Could not connect to Bybit. Check your credentials.",
        variant: data.status?.connected ? "default" : "destructive",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Reconnect Failed",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handleToggleMirror = (enabled: boolean) => {
    updateConfigMutation.mutate({ enabled });
  };

  const handleSaveSlPercent = () => {
    updateConfigMutation.mutate({ fixedSlPercent: fixedSlPercent });
  };

  const handleSaveLeverage = () => {
    updateConfigMutation.mutate({ leverage: parseInt(leverage, 10) });
  };

  if (credentialsLoading) {
    return (
      <div className="flex items-center justify-center py-8">
        <Loader2 className="h-6 w-6 animate-spin text-zinc-500" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase">
        Bybit Mirror Trading
      </h2>

      {/* Account Selector */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Bybit Accounts</CardTitle>
          <CardDescription>
            Select an account or add a new one
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Account buttons */}
          {credentials && credentials.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {credentials.map((cred) => (
                <Button
                  key={cred.id}
                  variant={selectedCredentialId === cred.id ? "default" : "outline"}
                  size="sm"
                  onClick={() => {
                    setSelectedCredentialId(cred.id);
                    setShowAddForm(false);
                  }}
                  className="relative"
                >
                  {cred.name}
                  {cred.demo && (
                    <span className="ml-1.5 text-[10px] px-1 py-0.5 rounded bg-blue-500/20 text-blue-400">
                      Demo
                    </span>
                  )}
                </Button>
              ))}
            </div>
          )}

          {/* Add new account button */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowAddForm(!showAddForm)}
            className="w-full"
          >
            <Plus className="h-4 w-4 mr-2" />
            Add Bybit Account
          </Button>

          {/* Add new account form */}
          {showAddForm && (
            <div className="space-y-4 p-4 border border-zinc-200 dark:border-zinc-800 rounded-lg">
              <div className="space-y-2">
                <Label htmlFor="new-name">Account Name</Label>
                <Input
                  id="new-name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="My Bybit Account"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="new-api-key">API Key</Label>
                <div className="relative">
                  <Input
                    id="new-api-key"
                    type={showApiKey ? "text" : "password"}
                    value={newApiKey}
                    onChange={(e) => setNewApiKey(e.target.value)}
                    placeholder="Enter your Bybit API key"
                    className="pr-10 font-mono text-sm"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-0 top-0 h-full"
                    onClick={() => setShowApiKey(!showApiKey)}
                  >
                    {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="new-api-secret">API Secret</Label>
                <div className="relative">
                  <Input
                    id="new-api-secret"
                    type={showApiSecret ? "text" : "password"}
                    value={newApiSecret}
                    onChange={(e) => setNewApiSecret(e.target.value)}
                    placeholder="Enter your Bybit API secret"
                    className="pr-10 font-mono text-sm"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-0 top-0 h-full"
                    onClick={() => setShowApiSecret(!showApiSecret)}
                  >
                    {showApiSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                </div>
              </div>

              <div className="text-xs bg-amber-500/10 text-amber-400 p-3 rounded border border-amber-500/20 space-y-2">
                <p className="font-medium">Important: You need Demo Trading API keys</p>
                <ol className="list-decimal list-inside space-y-1 text-amber-300">
                  <li>Go to <a href="https://www.bybit.com" target="_blank" rel="noopener noreferrer" className="underline">bybit.com</a></li>
                  <li>Click your profile → Switch to "Demo Trading" mode</li>
                  <li>Go to API Management and create a new API key</li>
                </ol>
              </div>

              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => testConnectionMutation.mutate()}
                  disabled={!newApiKey || !newApiSecret || testConnectionMutation.isPending}
                >
                  {testConnectionMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Testing...
                    </>
                  ) : (
                    "Test Connection"
                  )}
                </Button>
                <Button
                  onClick={() => createCredentialMutation.mutate()}
                  disabled={!newApiKey || !newApiSecret || createCredentialMutation.isPending}
                >
                  {createCredentialMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    "Save Account"
                  )}
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => setShowAddForm(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Selected Account Details */}
      {selectedCredential && !showAddForm && (
        <>
          {/* Status Card */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-lg flex items-center gap-2">
                    {selectedCredential.name}
                    {selectedCredential.demo && (
                      <span className="text-xs px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">
                        Demo
                      </span>
                    )}
                  </CardTitle>
                  <CardDescription>
                    API Key: {selectedCredential.apiKeyPreview}
                  </CardDescription>
                </div>
                <div className="flex items-center gap-3">
                  {mirrorConfig?.enabled ? (
                    <span className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-lime-500/10 text-lime-500 border border-lime-500/20">
                      <CheckCircle className="h-3 w-3" />
                      Active
                    </span>
                  ) : (
                    <span className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-zinc-500/10 text-zinc-400 border border-zinc-500/20">
                      <XCircle className="h-3 w-3" />
                      Inactive
                    </span>
                  )}
                  <Switch
                    checked={mirrorConfig?.enabled ?? false}
                    onCheckedChange={handleToggleMirror}
                    disabled={configLoading || updateConfigMutation.isPending}
                  />
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-0 space-y-3">
              {accountInfo && (
                <div className="flex items-center justify-between p-3 bg-zinc-100 dark:bg-zinc-900 rounded-lg">
                  <div>
                    <div className="text-xs text-zinc-500 uppercase tracking-wide">Bybit Balance</div>
                    <div className="text-lg font-medium text-zinc-900 dark:text-zinc-100">
                      ${parseFloat(accountInfo.totalWalletBalance).toFixed(2)} USDT
                    </div>
                    <div className="text-xs text-zinc-500">
                      Available: ${parseFloat(accountInfo.totalAvailableBalance).toFixed(2)}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => refetchAccount()}
                    disabled={accountLoading}
                  >
                    <RefreshCw className={`h-4 w-4 ${accountLoading ? "animate-spin" : ""}`} />
                  </Button>
                </div>
              )}
              {mirrorConfig?.enabled && (
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      onClick={() => syncPositionsMutation.mutate(false)}
                      disabled={syncPositionsMutation.isPending || resetMirrorMutation.isPending}
                    >
                      {syncPositionsMutation.isPending ? (
                        <>
                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                          Syncing...
                        </>
                      ) : (
                        <>
                          <RefreshCw className="h-4 w-4 mr-2" />
                          Sync Positions
                        </>
                      )}
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => syncPositionsMutation.mutate(true)}
                      disabled={syncPositionsMutation.isPending || resetMirrorMutation.isPending}
                      title="Force sync all positions even if already mirrored"
                    >
                      Force
                    </Button>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full text-zinc-500"
                    onClick={() => resetMirrorMutation.mutate()}
                    disabled={resetMirrorMutation.isPending || syncPositionsMutation.isPending}
                    title="Clear all mirror tracking records (does NOT close Bybit positions)"
                  >
                    {resetMirrorMutation.isPending ? (
                      <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        Resetting...
                      </>
                    ) : (
                      "Reset Mirror Records"
                    )}
                  </Button>
                </div>
              )}
              {/* Delete account button */}
              <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => deleteCredentialMutation.mutate(selectedCredentialId!)}
                  disabled={deleteCredentialMutation.isPending}
                  className="w-full text-red-500 hover:text-red-600 hover:bg-red-500/10"
                >
                  {deleteCredentialMutation.isPending ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <Trash2 className="h-4 w-4 mr-2" />
                  )}
                  Delete This Account
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Open Positions Card - Only show when mirror is enabled */}
          {mirrorConfig?.enabled && (
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-lg">Open Positions</CardTitle>
                    <CardDescription>
                      Live positions on this Bybit account
                    </CardDescription>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => refetchPositions()}
                    disabled={positionsLoading}
                    className="h-8 w-8"
                  >
                    <RefreshCw className={`h-4 w-4 ${positionsLoading ? "animate-spin" : ""}`} />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="pt-0">
                {positionsLoading ? (
                  <div className="flex items-center justify-center py-4">
                    <Loader2 className="h-5 w-5 animate-spin text-zinc-500" />
                  </div>
                ) : !bybitPositions || bybitPositions.length === 0 ? (
                  <div className="text-center py-4 text-zinc-500 text-sm">
                    No open positions
                  </div>
                ) : (
                  <div className="space-y-2">
                    {bybitPositions.map((position, index) => {
                      const pnl = parseFloat(position.unrealizedPnl);
                      const entryPrice = parseFloat(position.entryPrice);
                      const markPrice = parseFloat(position.markPrice);
                      const pnlPercent = entryPrice > 0
                        ? ((markPrice - entryPrice) / entryPrice * 100 * (position.side === "LONG" ? 1 : -1))
                        : 0;
                      const isProfit = pnl >= 0;

                      return (
                        <div
                          key={`${position.symbol}-${position.side}-${index}`}
                          className="p-3 bg-zinc-100 dark:bg-zinc-900 rounded-lg"
                        >
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-sm">{position.symbol}</span>
                              <span className={`text-xs px-1.5 py-0.5 rounded ${
                                position.side === "LONG"
                                  ? "bg-lime-500/20 text-lime-400"
                                  : "bg-red-500/20 text-red-400"
                              }`}>
                                {position.side}
                              </span>
                              <span className="text-xs text-zinc-500">{position.leverage}x</span>
                            </div>
                            <div className={`text-sm font-medium ${
                              isProfit ? "text-lime-400" : "text-red-400"
                            }`}>
                              {isProfit ? "+" : ""}{pnl.toFixed(2)} USDT
                              <span className="text-xs ml-1 opacity-70">
                                ({isProfit ? "+" : ""}{pnlPercent.toFixed(2)}%)
                              </span>
                            </div>
                          </div>
                          <div className="grid grid-cols-3 gap-2 text-xs">
                            <div>
                              <div className="text-zinc-500">Size</div>
                              <div className="text-zinc-300">{parseFloat(position.size).toFixed(4)}</div>
                            </div>
                            <div>
                              <div className="text-zinc-500">Entry</div>
                              <div className="text-zinc-300">${entryPrice.toFixed(4)}</div>
                            </div>
                            <div>
                              <div className="text-zinc-500">Mark</div>
                              <div className="text-zinc-300">${markPrice.toFixed(4)}</div>
                            </div>
                          </div>
                          {(position.takeProfit !== "0" || position.stopLoss !== "0") && (
                            <div className="mt-2 pt-2 border-t border-zinc-200 dark:border-zinc-800 flex gap-4 text-xs">
                              {position.takeProfit !== "0" && (
                                <div>
                                  <span className="text-zinc-500">TP:</span>
                                  <span className="text-lime-400 ml-1">${parseFloat(position.takeProfit).toFixed(4)}</span>
                                </div>
                              )}
                              {position.stopLoss !== "0" && (
                                <div>
                                  <span className="text-zinc-500">SL:</span>
                                  <span className="text-red-400 ml-1">${parseFloat(position.stopLoss).toFixed(4)}</span>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {/* Total PnL summary */}
                    {bybitPositions.length > 1 && (
                      <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 flex justify-between items-center">
                        <span className="text-sm text-zinc-500">Total Unrealized PnL:</span>
                        <span className={`text-sm font-medium ${
                          bybitPositions.reduce((sum, p) => sum + parseFloat(p.unrealizedPnl), 0) >= 0
                            ? "text-lime-400"
                            : "text-red-400"
                        }`}>
                          {bybitPositions.reduce((sum, p) => sum + parseFloat(p.unrealizedPnl), 0) >= 0 ? "+" : ""}
                          {bybitPositions.reduce((sum, p) => sum + parseFloat(p.unrealizedPnl), 0).toFixed(2)} USDT
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Mirror Settings Card */}
          <Card>
            <CardHeader>
              <CardTitle>Mirror Settings</CardTitle>
              <CardDescription>
                Configure how trades are mirrored to this Bybit account
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="p-3 bg-blue-500/10 border border-blue-500/20 rounded-lg">
                <div className="flex items-start gap-2">
                  <Info className="h-4 w-4 text-blue-400 mt-0.5 flex-shrink-0" />
                  <div className="text-sm text-blue-300">
                    <p className="font-medium">Proportional Position Sizing</p>
                    <p className="text-blue-400 mt-1">
                      Positions are sized proportionally to your account balance.
                      If Aster uses 5% of its account for a position, Bybit will also use 5% of its account.
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="bybit-leverage">Bybit Leverage</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="bybit-leverage"
                    type="number"
                    value={leverage}
                    onChange={(e) => setLeverage(e.target.value)}
                    placeholder="1"
                    className="w-24"
                    min="1"
                    max="100"
                    step="1"
                  />
                  <span className="text-sm text-zinc-500">x</span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleSaveLeverage}
                    disabled={updateConfigMutation.isPending}
                  >
                    Save
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Independent leverage for Bybit (separate from Aster).
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="fixed-sl">Fixed Stop Loss (%)</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="fixed-sl"
                    type="number"
                    value={fixedSlPercent}
                    onChange={(e) => setFixedSlPercent(e.target.value)}
                    placeholder="20"
                    className="w-24"
                    min="1"
                    max="100"
                    step="0.5"
                  />
                  <span className="text-sm text-zinc-500">%</span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleSaveSlPercent}
                    disabled={updateConfigMutation.isPending}
                  >
                    Save
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Stop loss percentage from entry price (ignores AsterDex SL).
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Activity Log Card - Only show when mirror is enabled */}
          {mirrorConfig?.enabled && (
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-lg">Activity Log</CardTitle>
                    <CardDescription>
                      Real-time mirror trading activity for {selectedCredential.name}
                    </CardDescription>
                    {mirrorStatus && (
                      <div className="mt-2 flex items-center gap-2 text-xs">
                        <span className={`flex items-center gap-1 px-2 py-0.5 rounded ${mirrorStatus.connected || mirrorStatus.clientConnected ? 'bg-lime-500/10 text-lime-400' : 'bg-red-500/10 text-red-400'}`}>
                          {mirrorStatus.connected || mirrorStatus.clientConnected ? <CheckCircle className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                          {mirrorStatus.connected || mirrorStatus.clientConnected ? 'Bybit Connected' : 'Bybit Disconnected'}
                        </span>
                        <span className={`px-2 py-0.5 rounded ${mirrorStatus.enabled ? 'bg-lime-500/10 text-lime-400' : 'bg-zinc-500/10 text-zinc-400'}`}>
                          {mirrorStatus.enabled ? 'Mirroring Active' : 'Mirroring Inactive'}
                        </span>
                        {!(mirrorStatus.connected || mirrorStatus.clientConnected) && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-6 px-2 text-xs"
                            onClick={() => reconnectMutation.mutate()}
                            disabled={reconnectMutation.isPending}
                          >
                            {reconnectMutation.isPending ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              "Reconnect"
                            )}
                          </Button>
                        )}
                      </div>
                    )}
                    {mirrorStatus && !(mirrorStatus.connected || mirrorStatus.clientConnected) && (
                      <div className="mt-2 p-2 bg-amber-500/10 border border-amber-500/20 rounded text-xs text-amber-400">
                        <strong>Note:</strong> Bybit API is blocked from production servers.
                        Mirroring works in development mode only.
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => refetchLogs()}
                      className="h-8 w-8"
                    >
                      <RefreshCw className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => clearLogsMutation.mutate()}
                      disabled={clearLogsMutation.isPending || !mirrorLogs?.length}
                      className="text-xs text-zinc-500 hover:text-zinc-700"
                    >
                      Clear
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="pt-0">
                <div className="bg-zinc-950 rounded-lg border border-zinc-800 max-h-80 overflow-y-auto font-mono text-xs">
                  {!mirrorLogs?.length ? (
                    <div className="p-4 text-zinc-500 text-center">
                      No activity yet. Logs will appear here when trades are mirrored.
                    </div>
                  ) : (
                    <div className="divide-y divide-zinc-800/50">
                      {mirrorLogs.map((log) => (
                        <div key={log.id} className="p-2 hover:bg-zinc-900/50">
                          <div className="flex items-start gap-2">
                            <span className="flex-shrink-0 mt-0.5">
                              {log.type === "success" && <CheckCircle className="h-3.5 w-3.5 text-lime-500" />}
                              {log.type === "error" && <XCircle className="h-3.5 w-3.5 text-red-500" />}
                              {log.type === "warning" && <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />}
                              {log.type === "info" && <Info className="h-3.5 w-3.5 text-blue-500" />}
                            </span>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <span className={`font-medium ${
                                  log.type === "success" ? "text-lime-400" :
                                  log.type === "error" ? "text-red-400" :
                                  log.type === "warning" ? "text-amber-400" :
                                  "text-blue-400"
                                }`}>
                                  {log.action}
                                </span>
                                <span className="text-zinc-600">
                                  {new Date(log.timestamp).toLocaleTimeString()}
                                </span>
                              </div>
                              <div className="text-zinc-400 break-all">
                                {log.details}
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}

      {/* Empty state when no credentials */}
      {(!credentials || credentials.length === 0) && !showAddForm && (
        <Card>
          <CardContent className="py-8 text-center">
            <p className="text-zinc-500 mb-4">No Bybit accounts configured yet.</p>
            <Button onClick={() => setShowAddForm(true)}>
              <Plus className="h-4 w-4 mr-2" />
              Add Your First Account
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
