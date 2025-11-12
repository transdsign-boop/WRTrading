import { StrategyConfig } from "@/components/trading/StrategyConfig";
import { ApiKeyForm } from "@/components/ApiKeyForm";
import { ConnectionStatus } from "@/components/ConnectionStatus";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import type { InsertApiCredential } from "@shared/schema";
import { Edit2, Trash2, Save, Download, Eye } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCredentialContext } from "@/lib/credential-context";

interface Credential {
  id: string;
  name: string;
  exchange: string;
  isActive: boolean;
  createdAt: string;
  apiKeyPreview: string;
}

interface SavedConfig {
  id: string;
  name: string;
  description: string | null;
  globalConfig: string;
  strategies: string;
  createdAt: string;
  updatedAt: string;
}

export default function Settings() {
  const [activeSection, setActiveSection] = useState<"strategy" | "settings" | "saved-configs">("strategy");
  const [isLoading, setIsLoading] = useState(false);
  const [editingCredential, setEditingCredential] = useState<Credential | null>(null);
  const [editForm, setEditForm] = useState({ name: "", apiKey: "", apiSecret: "" });
  const [showSaveDialog, setShowSaveDialog] = useState(false);
  const [showLoadDialog, setShowLoadDialog] = useState(false);
  const [showViewDialog, setShowViewDialog] = useState(false);
  const [saveForm, setSaveForm] = useState({ name: "", description: "" });
  const [selectedConfig, setSelectedConfig] = useState<SavedConfig | null>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { selectedCredentialId } = useCredentialContext();

  const sections = [
    { id: "strategy" as const, label: "Strategy Config" },
    { id: "settings" as const, label: "API Settings" },
    { id: "saved-configs" as const, label: "Saved Configs" },
  ];

  // Fetch existing credentials
  const { data: credentials = [] } = useQuery<Credential[]>({
    queryKey: ["credentials"],
    queryFn: async () => {
      const response = await fetch("/api/credentials");
      if (!response.ok) throw new Error("Failed to fetch credentials");
      return response.json();
    },
  });

  // Check if connected (has credentials)
  const isConnected = credentials.length > 0;

  // Fetch saved configurations
  const { data: savedConfigs = [] } = useQuery<SavedConfig[]>({
    queryKey: ["saved-configurations"],
    queryFn: async () => {
      const response = await fetch("/api/saved-configurations");
      if (!response.ok) throw new Error("Failed to fetch saved configurations");
      return response.json();
    },
  });

  // Save configuration mutation
  const saveConfigMutation = useMutation({
    mutationFn: async (data: { name: string; description: string }) => {
      const response = await fetch("/api/saved-configurations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...data, credentialId: selectedCredentialId }),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to save configuration");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["saved-configurations"] });
      setShowSaveDialog(false);
      setSaveForm({ name: "", description: "" });
      toast({
        title: "Success",
        description: "Configuration saved successfully!",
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

  // Load configuration mutation
  const loadConfigMutation = useMutation({
    mutationFn: async (configId: string) => {
      const response = await fetch(`/api/saved-configurations/${configId}/load`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credentialId: selectedCredentialId }),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to load configuration");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["trading-config"] });
      queryClient.invalidateQueries({ queryKey: ["asset-strategies"] });
      setShowLoadDialog(false);
      setSelectedConfig(null);
      toast({
        title: "Success",
        description: "Configuration loaded successfully!",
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

  // Delete configuration mutation
  const deleteConfigMutation = useMutation({
    mutationFn: async (configId: string) => {
      const response = await fetch(`/api/saved-configurations/${configId}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to delete configuration");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["saved-configurations"] });
      toast({
        title: "Success",
        description: "Configuration deleted successfully!",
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

  const handleSubmit = async (data: InsertApiCredential) => {
    console.log("Saving API credentials:", data);
    setIsLoading(true);

    try {
      const response = await fetch("/api/credentials", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(data),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to save credentials");
      }

      const result = await response.json();
      console.log("Credentials saved successfully:", result);

      // Refresh credentials list
      queryClient.invalidateQueries({ queryKey: ["credentials"] });
      queryClient.invalidateQueries({ queryKey: ["account"] });

      toast({
        title: "Success",
        description: "Credentials saved and validated successfully!",
      });
    } catch (error: any) {
      console.error("Error saving credentials:", error);
      toast({
        title: "Error",
        description: `Failed to save credentials: ${error.message}`,
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<InsertApiCredential> }) => {
      const response = await fetch(`/api/credentials/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to update credential");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["credentials"] });
      setEditingCredential(null);
      toast({
        title: "Success",
        description: "Credential updated successfully!",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: `Failed to update credential: ${error.message}`,
        variant: "destructive",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/credentials/${id}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to delete credential");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["credentials"] });
      toast({
        title: "Success",
        description: "Credential deleted successfully!",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: `Failed to delete credential: ${error.message}`,
        variant: "destructive",
      });
    },
  });

  const handleEdit = (credential: Credential) => {
    setEditingCredential(credential);
    setEditForm({
      name: credential.name,
      apiKey: "",
      apiSecret: "",
    });
  };

  const handleUpdate = () => {
    if (!editingCredential) return;

    const updates: Partial<InsertApiCredential> = {};
    if (editForm.name && editForm.name !== editingCredential.name) {
      updates.name = editForm.name;
    }
    if (editForm.apiKey) updates.apiKey = editForm.apiKey;
    if (editForm.apiSecret) updates.apiSecret = editForm.apiSecret;

    if (Object.keys(updates).length === 0) {
      toast({
        title: "No changes",
        description: "No changes were made",
      });
      setEditingCredential(null);
      return;
    }

    updateMutation.mutate({ id: editingCredential.id, data: updates });
  };

  const handleDelete = (credential: Credential) => {
    if (confirm(`Are you sure you want to delete "${credential.name}"? This action cannot be undone.`)) {
      deleteMutation.mutate(credential.id);
    }
  };

  return (
    <div className="space-y-16">
      {/* Section Tabs */}
      <div className="flex items-center gap-8 border-b border-zinc-800">
        {sections.map((section) => (
          <button
            key={section.id}
            onClick={() => setActiveSection(section.id)}
            className={`pb-4 text-sm font-light tracking-wide transition-all duration-300 ${
              activeSection === section.id
                ? "text-black dark:text-white border-b-2 border-black dark:border-white"
                : "text-zinc-500 hover:text-zinc-300 dark:text-zinc-500 dark:hover:text-zinc-300"
            }`}
          >
            {section.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="mt-12">
        {activeSection === "strategy" && (
          <div className="space-y-8">
            <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase">
              Trading Strategy & Assets
            </h2>
            <StrategyConfig />
          </div>
        )}

        {activeSection === "settings" && (
          <div className="space-y-8">
            <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase">
              API Configuration
            </h2>

            <Card>
              <CardHeader>
                <CardTitle>Connection Status</CardTitle>
                <CardDescription>
                  Current status of your Aster DEX API connection
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ConnectionStatus isConnected={isConnected} />
              </CardContent>
            </Card>

            {credentials.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Stored Credentials</CardTitle>
                  <CardDescription>
                    Your saved API credentials
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3">
                    {credentials.map((cred) => (
                      <div
                        key={cred.id}
                        className="flex items-center justify-between p-3 border border-zinc-300 dark:border-zinc-800 rounded-lg"
                      >
                        <div className="space-y-1">
                          <div className="font-medium text-zinc-950 dark:text-zinc-200">{cred.name}</div>
                          <div className="text-xs text-zinc-600 dark:text-zinc-500 font-mono">
                            {cred.apiKeyPreview}
                          </div>
                          <div className="text-xs text-zinc-950 dark:text-zinc-600">
                            Added {new Date(cred.createdAt).toLocaleDateString()}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs px-2 py-1 rounded-full bg-lime-500/10 text-black dark:text-lime-400 border border-zinc-300 dark:border-lime-500/20">
                            Active
                          </span>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleEdit(cred)}
                            className="h-8 w-8 text-zinc-400 hover:text-zinc-200"
                          >
                            <Edit2 className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleDelete(cred)}
                            className="h-8 w-8 text-zinc-400 hover:text-red-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            <ApiKeyForm onSubmit={handleSubmit} isLoading={isLoading} />

            <Card>
              <CardHeader>
                <CardTitle>Database Status</CardTitle>
                <CardDescription>
                  SQLite database for storing trading data
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Status</span>
                    <span className="font-mono text-green-500">Connected</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Tables</span>
                    <span className="font-mono">4 (Credentials, Trades, Positions, Liquidations)</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Storage</span>
                    <span className="font-mono">Ready</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {activeSection === "saved-configs" && (
          <div className="space-y-8">
            <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase">
              Saved Configurations
            </h2>

            <Card>
              <CardHeader>
                <CardTitle>Save Current Configuration</CardTitle>
                <CardDescription>
                  Save your current trading configuration and strategies for later use
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button
                  onClick={() => setShowSaveDialog(true)}
                  disabled={!selectedCredentialId}
                  className="w-full"
                >
                  <Save className="h-4 w-4 mr-2" />
                  Save Current Configuration
                </Button>
                {!selectedCredentialId && (
                  <p className="text-xs text-zinc-500 mt-2">
                    Please select a credential from the dropdown to save its configuration
                  </p>
                )}
              </CardContent>
            </Card>

            {savedConfigs.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Saved Configurations</CardTitle>
                  <CardDescription>
                    Load or delete previously saved configurations
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3">
                    {savedConfigs.map((config) => (
                      <div
                        key={config.id}
                        className="flex items-center justify-between p-4 border border-zinc-300 dark:border-zinc-800 rounded-lg"
                      >
                        <div className="space-y-1 flex-1">
                          <div className="font-medium text-zinc-950 dark:text-zinc-200">
                            {config.name}
                          </div>
                          {config.description && (
                            <div className="text-sm text-zinc-600 dark:text-zinc-500">
                              {config.description}
                            </div>
                          )}
                          <div className="text-xs text-zinc-950 dark:text-zinc-600">
                            Saved {new Date(config.createdAt).toLocaleDateString()}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setSelectedConfig(config);
                              setShowViewDialog(true);
                            }}
                            className="text-zinc-400 hover:text-zinc-200"
                          >
                            <Eye className="h-4 w-4 mr-2" />
                            View
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setSelectedConfig(config);
                              setShowLoadDialog(true);
                            }}
                            disabled={!selectedCredentialId}
                            className="text-zinc-400 hover:text-zinc-200"
                          >
                            <Download className="h-4 w-4 mr-2" />
                            Load
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => {
                              if (confirm(`Are you sure you want to delete "${config.name}"? This action cannot be undone.`)) {
                                deleteConfigMutation.mutate(config.id);
                              }
                            }}
                            className="h-8 w-8 text-zinc-400 hover:text-red-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </div>

      {/* Edit Credential Dialog */}
      <Dialog open={!!editingCredential} onOpenChange={(open) => !open && setEditingCredential(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Credential</DialogTitle>
            <DialogDescription>
              Update the name or API credentials. Leave API fields blank to keep existing values.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="edit-name">Name</Label>
              <Input
                id="edit-name"
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                placeholder="Credential name"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-api-key">API Key (optional)</Label>
              <Input
                id="edit-api-key"
                type="password"
                value={editForm.apiKey}
                onChange={(e) => setEditForm({ ...editForm, apiKey: e.target.value })}
                placeholder="Leave blank to keep current"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-api-secret">API Secret (optional)</Label>
              <Input
                id="edit-api-secret"
                type="password"
                value={editForm.apiSecret}
                onChange={(e) => setEditForm({ ...editForm, apiSecret: e.target.value })}
                placeholder="Leave blank to keep current"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => setEditingCredential(null)}
            >
              Cancel
            </Button>
            <Button
              onClick={handleUpdate}
              disabled={updateMutation.isPending}
            >
              {updateMutation.isPending ? "Saving..." : "Save Changes"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Save Configuration Dialog */}
      <Dialog open={showSaveDialog} onOpenChange={setShowSaveDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save Configuration</DialogTitle>
            <DialogDescription>
              Save your current trading configuration and strategies for later use
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="config-name">Configuration Name</Label>
              <Input
                id="config-name"
                value={saveForm.name}
                onChange={(e) => setSaveForm({ ...saveForm, name: e.target.value })}
                placeholder="e.g., Conservative Strategy, Aggressive Scalping"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="config-description">Description (optional)</Label>
              <Textarea
                id="config-description"
                value={saveForm.description}
                onChange={(e) => setSaveForm({ ...saveForm, description: e.target.value })}
                placeholder="Describe this configuration..."
                rows={3}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setShowSaveDialog(false);
                setSaveForm({ name: "", description: "" });
              }}
            >
              Cancel
            </Button>
            <Button
              onClick={() => saveConfigMutation.mutate(saveForm)}
              disabled={!saveForm.name || saveConfigMutation.isPending}
            >
              {saveConfigMutation.isPending ? "Saving..." : "Save Configuration"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Load Configuration Dialog */}
      <Dialog open={showLoadDialog} onOpenChange={setShowLoadDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Load Configuration</DialogTitle>
            <DialogDescription>
              This will replace your current trading configuration and strategies. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          {selectedConfig && (
            <div className="py-4 space-y-2">
              <div>
                <span className="font-medium">Configuration: </span>
                <span>{selectedConfig.name}</span>
              </div>
              {selectedConfig.description && (
                <div>
                  <span className="font-medium">Description: </span>
                  <span className="text-sm text-zinc-500">{selectedConfig.description}</span>
                </div>
              )}
              <div>
                <span className="font-medium">Created: </span>
                <span className="text-sm text-zinc-500">
                  {new Date(selectedConfig.createdAt).toLocaleString()}
                </span>
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setShowLoadDialog(false);
                setSelectedConfig(null);
              }}
            >
              Cancel
            </Button>
            <Button
              onClick={() => selectedConfig && loadConfigMutation.mutate(selectedConfig.id)}
              disabled={loadConfigMutation.isPending}
              variant="default"
            >
              {loadConfigMutation.isPending ? "Loading..." : "Load Configuration"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* View Configuration Dialog */}
      <Dialog open={showViewDialog} onOpenChange={setShowViewDialog}>
        <DialogContent className="max-w-3xl max-h-[80vh]">
          <DialogHeader>
            <DialogTitle>View Configuration</DialogTitle>
            <DialogDescription>
              Preview the configuration settings before loading
            </DialogDescription>
          </DialogHeader>
          {selectedConfig && (() => {
            try {
              const globalConfig = JSON.parse(selectedConfig.globalConfig);
              const strategies = JSON.parse(selectedConfig.strategies);

              return (
                <ScrollArea className="max-h-[60vh] pr-4">
                  <div className="space-y-6 py-4">
                    {/* Configuration Info */}
                    <div className="space-y-2">
                      <h3 className="font-medium text-lg text-zinc-950 dark:text-zinc-200">
                        {selectedConfig.name}
                      </h3>
                      {selectedConfig.description && (
                        <p className="text-sm text-zinc-600 dark:text-zinc-400">
                          {selectedConfig.description}
                        </p>
                      )}
                      <p className="text-xs text-zinc-500">
                        Saved {new Date(selectedConfig.createdAt).toLocaleString()}
                      </p>
                    </div>

                    {/* Global Configuration */}
                    <div className="space-y-3">
                      <h4 className="font-medium text-sm text-zinc-950 dark:text-zinc-200 uppercase tracking-wide">
                        Global Settings
                      </h4>
                      <div className="grid grid-cols-2 gap-3 bg-zinc-50 dark:bg-zinc-900 rounded-lg p-4 border border-zinc-300 dark:border-zinc-800">
                        <div>
                          <span className="text-xs text-zinc-600 dark:text-zinc-500">Max Concurrent Positions</span>
                          <p className="font-medium text-zinc-950 dark:text-zinc-200">{globalConfig.maxConcurrentPositions}</p>
                        </div>
                        <div>
                          <span className="text-xs text-zinc-600 dark:text-zinc-500">Max Capital Per Asset</span>
                          <p className="font-medium text-zinc-950 dark:text-zinc-200">{globalConfig.maxCapitalPerAssetPercent}%</p>
                        </div>
                        <div>
                          <span className="text-xs text-zinc-600 dark:text-zinc-500">Hedge Mode</span>
                          <p className="font-medium text-zinc-950 dark:text-zinc-200">{globalConfig.hedgeModeEnabled ? "Enabled" : "Disabled"}</p>
                        </div>
                        <div>
                          <span className="text-xs text-zinc-600 dark:text-zinc-500">Trading Status</span>
                          <p className="font-medium text-zinc-950 dark:text-zinc-200">{globalConfig.enabled ? "Enabled" : "Disabled"}</p>
                        </div>
                      </div>
                    </div>

                    {/* Asset Strategies */}
                    <div className="space-y-3">
                      <h4 className="font-medium text-sm text-zinc-950 dark:text-zinc-200 uppercase tracking-wide">
                        Asset Strategies ({strategies.length})
                      </h4>
                      <div className="space-y-2">
                        {strategies.map((strategy: any, idx: number) => (
                          <div
                            key={idx}
                            className="bg-zinc-50 dark:bg-zinc-900 rounded-lg p-4 border border-zinc-300 dark:border-zinc-800"
                          >
                            <div className="flex items-center justify-between mb-3">
                              <h5 className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.symbol}</h5>
                              <span className={`text-xs px-2 py-1 rounded-full ${
                                strategy.enabled
                                  ? "bg-lime-500/10 text-black dark:text-lime-400 border border-zinc-300 dark:border-lime-500/20"
                                  : "bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 border border-zinc-300 dark:border-zinc-700"
                              }`}>
                                {strategy.enabled ? "Enabled" : "Disabled"}
                              </span>
                            </div>
                            <div className="grid grid-cols-3 gap-3 text-sm">
                              <div>
                                <span className="text-xs text-zinc-600 dark:text-zinc-500">Leverage</span>
                                <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.leverage}x</p>
                              </div>
                              <div>
                                <span className="text-xs text-zinc-600 dark:text-zinc-500">Margin Type</span>
                                <p className="font-medium text-zinc-950 dark:text-zinc-200 capitalize">{strategy.marginType}</p>
                              </div>
                              <div>
                                <span className="text-xs text-zinc-600 dark:text-zinc-500">Base Position</span>
                                <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.basePositionSizePercent}%</p>
                              </div>
                              <div>
                                <span className="text-xs text-zinc-600 dark:text-zinc-500">Take Profit</span>
                                <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.takeProfitPercent}%</p>
                              </div>
                              <div>
                                <span className="text-xs text-zinc-600 dark:text-zinc-500">Stop Loss</span>
                                <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.stopLossPercent}%</p>
                              </div>
                              <div>
                                <span className="text-xs text-zinc-600 dark:text-zinc-500">DCA Multiplier</span>
                                <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.dcaMultiplier}x</p>
                              </div>
                              <div>
                                <span className="text-xs text-zinc-600 dark:text-zinc-500">Max Position</span>
                                <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.maxPositionSizePercent}%</p>
                              </div>
                              <div>
                                <span className="text-xs text-zinc-600 dark:text-zinc-500">Min Percentile</span>
                                <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.minLiquidationPercentile}</p>
                              </div>
                              <div>
                                <span className="text-xs text-zinc-600 dark:text-zinc-500">Cooldown</span>
                                <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.cooldownSeconds}s</p>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </ScrollArea>
              );
            } catch (error) {
              return (
                <div className="py-8 text-center text-red-500">
                  Error parsing configuration data
                </div>
              );
            }
          })()}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setShowViewDialog(false);
                setSelectedConfig(null);
              }}
            >
              Close
            </Button>
            <Button
              onClick={() => {
                setShowViewDialog(false);
                setShowLoadDialog(true);
              }}
              disabled={!selectedCredentialId}
            >
              Load This Configuration
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
