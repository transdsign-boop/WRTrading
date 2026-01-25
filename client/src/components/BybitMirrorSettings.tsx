import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { Eye, EyeOff, Loader2, Trash2, CheckCircle, XCircle, RefreshCw, AlertCircle, Info, AlertTriangle } from "lucide-react";

interface BybitCredential {
  id: string;
  name: string;
  apiKeyPreview: string;
  createdAt: string;
}

interface BybitMirrorConfig {
  id: string;
  enabled: boolean;
  positionSizeMultiplier: string;
  fixedSlPercent: string;
}

interface BybitAccountInfo {
  totalWalletBalance: string;
  totalAvailableBalance: string;
  totalUnrealisedPnl: string;
}

interface MirrorLogEntry {
  id: string;
  timestamp: string;
  type: "info" | "success" | "warning" | "error";
  action: string;
  details: string;
}

export function BybitMirrorSettings() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Form state
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [showApiSecret, setShowApiSecret] = useState(false);
  const [positionSizeMultiplier, setPositionSizeMultiplier] = useState("100");
  const [fixedSlPercent, setFixedSlPercent] = useState("20");

  // Fetch existing credentials
  const { data: credentials, isLoading: credentialsLoading } = useQuery<BybitCredential | null>({
    queryKey: ["bybit-credentials"],
    queryFn: async () => {
      const response = await fetch("/api/bybit/credentials");
      if (!response.ok) throw new Error("Failed to fetch credentials");
      return response.json();
    },
  });

  // Fetch mirror config
  const { data: mirrorConfig, isLoading: configLoading } = useQuery<BybitMirrorConfig>({
    queryKey: ["bybit-mirror-config"],
    queryFn: async () => {
      const response = await fetch("/api/bybit/mirror-config");
      if (!response.ok) throw new Error("Failed to fetch config");
      const data = await response.json();
      // Update local state when data loads
      setPositionSizeMultiplier((parseFloat(data.positionSizeMultiplier) * 100).toString());
      setFixedSlPercent(data.fixedSlPercent || "20");
      return data;
    },
  });

  // Fetch account info (only when credentials exist)
  const { data: accountInfo, isLoading: accountLoading, refetch: refetchAccount } = useQuery<BybitAccountInfo>({
    queryKey: ["bybit-account"],
    queryFn: async () => {
      const response = await fetch("/api/bybit/account");
      if (!response.ok) throw new Error("Failed to fetch account");
      return response.json();
    },
    enabled: !!credentials,
    refetchInterval: 30000, // Refresh every 30 seconds
  });

  // Fetch mirror service status (only when enabled)
  const { data: mirrorStatus } = useQuery<{ enabled: boolean; configEnabled: boolean; clientConnected: boolean; initialized: boolean }>({
    queryKey: ["bybit-mirror-status"],
    queryFn: async () => {
      const response = await fetch("/api/bybit/mirror-status");
      if (!response.ok) throw new Error("Failed to fetch status");
      return response.json();
    },
    enabled: !!mirrorConfig?.enabled,
    refetchInterval: 5000,
  });

  // Fetch mirror logs (only when enabled)
  const { data: mirrorLogs, refetch: refetchLogs } = useQuery<MirrorLogEntry[]>({
    queryKey: ["bybit-mirror-logs"],
    queryFn: async () => {
      const response = await fetch("/api/bybit/mirror-logs?limit=50");
      if (!response.ok) throw new Error("Failed to fetch logs");
      return response.json();
    },
    enabled: !!mirrorConfig?.enabled,
    refetchInterval: 5000, // Refresh every 5 seconds when enabled
  });

  // Test connection mutation
  const testConnectionMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/bybit/test-connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey, apiSecret, demo: true }),
      });
      if (!response.ok) {
        let errorMessage = "Connection failed";
        try {
          const error = await response.json();
          errorMessage = error.message || errorMessage;
        } catch {
          errorMessage = `Server error (${response.status}): ${response.statusText}`;
        }
        throw new Error(errorMessage);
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

  // Save credentials mutation
  const saveCredentialsMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/bybit/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey, apiSecret, demo: true, name: "Bybit Demo" }),
      });
      if (!response.ok) {
        let errorMessage = "Failed to save credentials";
        try {
          const error = await response.json();
          errorMessage = error.message || errorMessage;
        } catch {
          errorMessage = `Server error (${response.status}): ${response.statusText}`;
        }
        throw new Error(errorMessage);
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bybit-credentials"] });
      queryClient.invalidateQueries({ queryKey: ["bybit-account"] });
      setApiKey("");
      setApiSecret("");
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

  // Delete credentials mutation
  const deleteCredentialsMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/bybit/credentials", { method: "DELETE" });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to delete credentials");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bybit-credentials"] });
      queryClient.invalidateQueries({ queryKey: ["bybit-account"] });
      queryClient.invalidateQueries({ queryKey: ["bybit-mirror-config"] });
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
      const response = await fetch("/api/bybit/mirror-config", {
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
      queryClient.invalidateQueries({ queryKey: ["bybit-mirror-config"] });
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
      const response = await fetch("/api/bybit/mirror-logs", { method: "DELETE" });
      if (!response.ok) throw new Error("Failed to clear logs");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["bybit-mirror-logs"] });
    },
  });

  // Sync existing positions mutation
  const syncPositionsMutation = useMutation({
    mutationFn: async (force: boolean = false) => {
      const response = await fetch("/api/bybit/sync-positions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force }),
      });
      if (!response.ok) {
        let errorMessage = "Failed to sync positions";
        try {
          const error = await response.json();
          errorMessage = error.message || errorMessage;
        } catch {
          // Response wasn't JSON, use status text
          errorMessage = `Server error: ${response.status} ${response.statusText}`;
        }
        throw new Error(errorMessage);
      }
      return response.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["bybit-mirror-logs"] });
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
      const response = await fetch("/api/bybit/mirror-positions", { method: "DELETE" });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to reset mirror records");
      }
      return response.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["bybit-mirror-logs"] });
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
      const response = await fetch("/api/bybit/reinitialize", { method: "POST" });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to reconnect");
      }
      return response.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["bybit-mirror-status"] });
      queryClient.invalidateQueries({ queryKey: ["bybit-mirror-logs"] });
      queryClient.invalidateQueries({ queryKey: ["bybit-account"] });
      toast({
        title: data.status?.clientConnected ? "Reconnected" : "Reconnection Failed",
        description: data.status?.clientConnected
          ? "Bybit mirror service is now connected"
          : "Could not connect to Bybit. Check your credentials.",
        variant: data.status?.clientConnected ? "default" : "destructive",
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

  const handleSaveMultiplier = () => {
    const multiplier = (parseFloat(positionSizeMultiplier) / 100).toFixed(2);
    updateConfigMutation.mutate({ positionSizeMultiplier: multiplier });
  };

  const handleSaveSlPercent = () => {
    updateConfigMutation.mutate({ fixedSlPercent: fixedSlPercent });
  };

  const isLoading = credentialsLoading || configLoading;

  if (isLoading) {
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

      {/* Status Card */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-lg">Mirror Status</CardTitle>
              <CardDescription>
                Mirror your AsterDex trades to Bybit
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
                disabled={!credentials || updateConfigMutation.isPending}
              />
            </div>
          </div>
        </CardHeader>
        {credentials && accountInfo && (
          <CardContent className="pt-0 space-y-3">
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
          </CardContent>
        )}
      </Card>

      {/* Credentials Card */}
      <Card>
        <CardHeader>
          <CardTitle>Bybit Demo API Credentials</CardTitle>
          <CardDescription>
            {credentials
              ? "Your Bybit Demo API credentials are configured"
              : "Enter your Bybit Demo API credentials to enable mirroring"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {credentials ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between p-3 border border-zinc-300 dark:border-zinc-800 rounded-lg">
                <div className="space-y-1">
                  <div className="font-medium text-zinc-950 dark:text-zinc-200">
                    {credentials.name}
                    <span className="ml-2 text-xs px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">
                      Demo
                    </span>
                  </div>
                  <div className="text-xs text-zinc-600 dark:text-zinc-500 font-mono">
                    {credentials.apiKeyPreview}
                  </div>
                  <div className="text-xs text-zinc-500">
                    Added {new Date(credentials.createdAt).toLocaleDateString()}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => deleteCredentialsMutation.mutate()}
                  disabled={deleteCredentialsMutation.isPending}
                  className="h-8 w-8 text-zinc-400 hover:text-red-400"
                >
                  {deleteCredentialsMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="bybit-api-key">API Key</Label>
                <div className="relative">
                  <Input
                    id="bybit-api-key"
                    type={showApiKey ? "text" : "password"}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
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
                <Label htmlFor="bybit-api-secret">API Secret</Label>
                <div className="relative">
                  <Input
                    id="bybit-api-secret"
                    type={showApiSecret ? "text" : "password"}
                    value={apiSecret}
                    onChange={(e) => setApiSecret(e.target.value)}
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
                  <li>Go to <a href="https://www.bybit.com" target="_blank" rel="noopener noreferrer" className="underline">bybit.com</a> (NOT testnet.bybit.com)</li>
                  <li>Click your profile → Switch to "Demo Trading" mode</li>
                  <li>Go to API Management and create a new API key</li>
                  <li>Use those keys here (they only work with Demo)</li>
                </ol>
              </div>

              <div className="flex gap-2 pt-2">
                <Button
                  variant="outline"
                  onClick={() => testConnectionMutation.mutate()}
                  disabled={!apiKey || !apiSecret || testConnectionMutation.isPending}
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
                  onClick={() => saveCredentialsMutation.mutate()}
                  disabled={!apiKey || !apiSecret || saveCredentialsMutation.isPending}
                >
                  {saveCredentialsMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    "Save Credentials"
                  )}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Mirror Settings Card */}
      {credentials && (
        <Card>
          <CardHeader>
            <CardTitle>Mirror Settings</CardTitle>
            <CardDescription>
              Configure how trades are mirrored to Bybit
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="position-size">Position Size Multiplier (%)</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="position-size"
                  type="number"
                  value={positionSizeMultiplier}
                  onChange={(e) => setPositionSizeMultiplier(e.target.value)}
                  placeholder="100"
                  className="w-24"
                  min="1"
                  max="200"
                />
                <span className="text-sm text-zinc-500">%</span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleSaveMultiplier}
                  disabled={updateConfigMutation.isPending}
                >
                  Save
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                100% = same position size as AsterDex. 50% = half the size.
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
      )}

      {/* Activity Log Card - Only show when mirror is enabled */}
      {mirrorConfig?.enabled && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-lg">Activity Log</CardTitle>
                <CardDescription>
                  Real-time mirror trading activity
                </CardDescription>
                {mirrorStatus && (
                  <div className="mt-2 flex items-center gap-2 text-xs">
                    <span className={`flex items-center gap-1 px-2 py-0.5 rounded ${mirrorStatus.clientConnected ? 'bg-lime-500/10 text-lime-400' : 'bg-red-500/10 text-red-400'}`}>
                      {mirrorStatus.clientConnected ? <CheckCircle className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                      {mirrorStatus.clientConnected ? 'Bybit Connected' : 'Bybit Disconnected'}
                    </span>
                    <span className={`px-2 py-0.5 rounded ${mirrorStatus.enabled ? 'bg-lime-500/10 text-lime-400' : 'bg-zinc-500/10 text-zinc-400'}`}>
                      {mirrorStatus.enabled ? 'Mirroring Active' : 'Mirroring Inactive'}
                    </span>
                    {!mirrorStatus.clientConnected && (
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
                {mirrorStatus && !mirrorStatus.clientConnected && (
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
    </div>
  );
}
