import { StrategyConfig } from "@/components/trading/StrategyConfig";
import { ApiKeyForm } from "@/components/ApiKeyForm";
import { ConnectionStatus } from "@/components/ConnectionStatus";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { useState, useRef } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import type { InsertApiCredential } from "@shared/schema";
import { Edit2, Trash2, Save, Download, Eye, Fingerprint } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCredentialContext } from "@/lib/credential-context";
import { useSyncedPreference } from "@/hooks/use-synced-preference";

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
  const [activeSection, setActiveSection] = useState<"strategy" | "settings" | "security">("strategy");
  const [isLoading, setIsLoading] = useState(false);
  const [editingCredential, setEditingCredential] = useState<Credential | null>(null);
  const [editForm, setEditForm] = useState({ name: "", apiKey: "", apiSecret: "" });
  const [showSaveDialog, setShowSaveDialog] = useState(false);
  const [showLoadDialog, setShowLoadDialog] = useState(false);
  const [showViewDialog, setShowViewDialog] = useState(false);
  const [saveForm, setSaveForm] = useState({ name: "", description: "" });
  const [selectedConfig, setSelectedConfig] = useState<SavedConfig | null>(null);
  const [editedGlobalConfig, setEditedGlobalConfig] = useState<any>(null);
  const [editedStrategies, setEditedStrategies] = useState<any[]>([]);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { selectedCredentialId } = useCredentialContext();
  const { changePin, isBiometricAvailable, isBiometricEnabled, setupBiometric, disableBiometric } = useAuth();
  const [isSettingUpBiometric, setIsSettingUpBiometric] = useState(false);

  // PIN change state
  const [currentPin, setCurrentPin] = useState(["", "", "", ""]);
  const [newPin, setNewPin] = useState(["", "", "", ""]);
  const [confirmPin, setConfirmPin] = useState(["", "", "", ""]);
  const currentPinRefs = useRef<(HTMLInputElement | null)[]>([]);
  const newPinRefs = useRef<(HTMLInputElement | null)[]>([]);
  const confirmPinRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Load config name from synced preferences (per credential)
  const prefKey = selectedCredentialId ? `loadedConfigName_${selectedCredentialId}` : 'loadedConfigName';
  const [loadedConfigName, setLoadedConfigName] = useSyncedPreference<string | null>(prefKey, null);

  const sections = [
    { id: "strategy" as const, label: "Strategy Config" },
    { id: "settings" as const, label: "API Settings" },
    { id: "security" as const, label: "Security" },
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
      queryClient.invalidateQueries({ queryKey: ["trading-strategies"] });
      queryClient.invalidateQueries({ queryKey: ["asset-strategies"] });
      setLoadedConfigName(selectedConfig?.name || null);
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

  // Update configuration mutation (saves edited values)
  const updateConfigMutation = useMutation({
    mutationFn: async (configId: string) => {
      const response = await fetch(`/api/saved-configurations/${configId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          globalConfig: JSON.stringify(editedGlobalConfig),
          strategies: JSON.stringify(editedStrategies),
        }),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to update configuration");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["saved-configurations"] });
      setShowViewDialog(false);
      setSelectedConfig(null);
      toast({
        title: "Success",
        description: "Configuration saved!",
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

  // PIN input handler
  const handlePinInput = (
    index: number,
    value: string,
    pinState: string[],
    setPinState: (pin: string[]) => void,
    refs: React.MutableRefObject<(HTMLInputElement | null)[]>,
    nextRefs?: React.MutableRefObject<(HTMLInputElement | null)[]>
  ) => {
    if (value && !/^\d$/.test(value)) return;

    const newPin = [...pinState];
    newPin[index] = value;
    setPinState(newPin);

    if (value && index < 3) {
      refs.current[index + 1]?.focus();
    } else if (value && index === 3 && nextRefs) {
      nextRefs.current[0]?.focus();
    }
  };

  const handlePinKeyDown = (
    index: number,
    e: React.KeyboardEvent<HTMLInputElement>,
    pinState: string[],
    refs: React.MutableRefObject<(HTMLInputElement | null)[]>,
    prevRefs?: React.MutableRefObject<(HTMLInputElement | null)[]>
  ) => {
    if (e.key === "Backspace" && !pinState[index] && index > 0) {
      refs.current[index - 1]?.focus();
    } else if (e.key === "Backspace" && !pinState[index] && index === 0 && prevRefs) {
      prevRefs.current[3]?.focus();
    }
  };

  const handleChangePin = () => {
    const currentPinStr = currentPin.join("");
    const newPinStr = newPin.join("");
    const confirmPinStr = confirmPin.join("");

    if (currentPinStr.length !== 4 || newPinStr.length !== 4 || confirmPinStr.length !== 4) {
      toast({
        title: "Error",
        description: "Please fill in all PIN fields",
        variant: "destructive",
      });
      return;
    }

    if (newPinStr !== confirmPinStr) {
      toast({
        title: "Error",
        description: "New PIN and confirmation do not match",
        variant: "destructive",
      });
      return;
    }

    const result = changePin(currentPinStr, newPinStr);
    if (result.success) {
      toast({
        title: "Success",
        description: "PIN changed successfully",
      });
      setCurrentPin(["", "", "", ""]);
      setNewPin(["", "", "", ""]);
      setConfirmPin(["", "", "", ""]);
    } else {
      toast({
        title: "Error",
        description: result.error || "Failed to change PIN",
        variant: "destructive",
      });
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
            <StrategyConfig
              loadedConfigName={loadedConfigName}
              onConfigModified={() => setLoadedConfigName(loadedConfigName ? "unsaved" : null)}
              savedConfigs={savedConfigs}
              onSaveClick={() => setShowSaveDialog(true)}
              onLoadClick={(config) => {
                setSelectedConfig(config);
                setShowLoadDialog(true);
              }}
              onViewClick={(config) => {
                setSelectedConfig(config);
                try {
                  setEditedGlobalConfig(JSON.parse(config.globalConfig));
                  const allStrategies = JSON.parse(config.strategies);
                  setEditedStrategies(allStrategies.filter((s: any) => s.enabled));
                } catch (e) {
                  setEditedGlobalConfig(null);
                  setEditedStrategies([]);
                }
                setShowViewDialog(true);
              }}
              onDeleteClick={(configId, configName) => {
                if (confirm(`Are you sure you want to delete "${configName}"? This action cannot be undone.`)) {
                  deleteConfigMutation.mutate(configId);
                }
              }}
            />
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

        {activeSection === "security" && (
          <div className="space-y-8">
            <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase">
              Security Settings
            </h2>

            <Card>
              <CardHeader>
                <CardTitle>Change PIN</CardTitle>
                <CardDescription>
                  Update your 4-digit login PIN
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* Current PIN */}
                <div className="space-y-2">
                  <Label className="text-sm text-zinc-500">Current PIN</Label>
                  <div className="flex gap-3">
                    {currentPin.map((digit, index) => (
                      <input
                        key={`current-${index}`}
                        ref={(el) => (currentPinRefs.current[index] = el)}
                        type="password"
                        inputMode="numeric"
                        maxLength={1}
                        value={digit}
                        onChange={(e) => handlePinInput(index, e.target.value, currentPin, setCurrentPin, currentPinRefs, newPinRefs)}
                        onKeyDown={(e) => handlePinKeyDown(index, e, currentPin, currentPinRefs)}
                        className="w-12 h-12 text-center text-xl font-light bg-transparent border border-zinc-700 rounded-md focus:outline-none focus:border-foreground transition-colors duration-200 text-foreground"
                        autoComplete="off"
                      />
                    ))}
                  </div>
                </div>

                {/* New PIN */}
                <div className="space-y-2">
                  <Label className="text-sm text-zinc-500">New PIN</Label>
                  <div className="flex gap-3">
                    {newPin.map((digit, index) => (
                      <input
                        key={`new-${index}`}
                        ref={(el) => (newPinRefs.current[index] = el)}
                        type="password"
                        inputMode="numeric"
                        maxLength={1}
                        value={digit}
                        onChange={(e) => handlePinInput(index, e.target.value, newPin, setNewPin, newPinRefs, confirmPinRefs)}
                        onKeyDown={(e) => handlePinKeyDown(index, e, newPin, newPinRefs, currentPinRefs)}
                        className="w-12 h-12 text-center text-xl font-light bg-transparent border border-zinc-700 rounded-md focus:outline-none focus:border-foreground transition-colors duration-200 text-foreground"
                        autoComplete="off"
                      />
                    ))}
                  </div>
                </div>

                {/* Confirm PIN */}
                <div className="space-y-2">
                  <Label className="text-sm text-zinc-500">Confirm New PIN</Label>
                  <div className="flex gap-3">
                    {confirmPin.map((digit, index) => (
                      <input
                        key={`confirm-${index}`}
                        ref={(el) => (confirmPinRefs.current[index] = el)}
                        type="password"
                        inputMode="numeric"
                        maxLength={1}
                        value={digit}
                        onChange={(e) => handlePinInput(index, e.target.value, confirmPin, setConfirmPin, confirmPinRefs)}
                        onKeyDown={(e) => handlePinKeyDown(index, e, confirmPin, confirmPinRefs, newPinRefs)}
                        className="w-12 h-12 text-center text-xl font-light bg-transparent border border-zinc-700 rounded-md focus:outline-none focus:border-foreground transition-colors duration-200 text-foreground"
                        autoComplete="off"
                      />
                    ))}
                  </div>
                </div>

                <Button onClick={handleChangePin} className="mt-4">
                  Update PIN
                </Button>
              </CardContent>
            </Card>

            {/* Biometric Authentication */}
            {isBiometricAvailable && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Fingerprint className="w-5 h-5" />
                    Biometric Login
                  </CardTitle>
                  <CardDescription>
                    Use fingerprint or Face ID for faster login
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm text-foreground">
                        {isBiometricEnabled ? "Biometric login is enabled" : "Biometric login is disabled"}
                      </p>
                      <p className="text-xs text-zinc-500 mt-1">
                        {isBiometricEnabled
                          ? "You can use your fingerprint or Face ID to unlock the app"
                          : "Enable to use fingerprint or Face ID instead of PIN"
                        }
                      </p>
                    </div>
                    {isBiometricEnabled ? (
                      <Button
                        variant="outline"
                        onClick={() => {
                          disableBiometric();
                          toast({
                            title: "Biometric Disabled",
                            description: "Biometric login has been disabled",
                          });
                        }}
                      >
                        Disable
                      </Button>
                    ) : (
                      <Button
                        onClick={async () => {
                          setIsSettingUpBiometric(true);
                          const result = await setupBiometric();
                          setIsSettingUpBiometric(false);
                          if (result.success) {
                            toast({
                              title: "Biometric Enabled",
                              description: "You can now use biometric login",
                            });
                          } else {
                            toast({
                              title: "Setup Failed",
                              description: result.error || "Failed to setup biometric",
                              variant: "destructive",
                            });
                          }
                        }}
                        disabled={isSettingUpBiometric}
                      >
                        {isSettingUpBiometric ? "Setting up..." : "Enable"}
                      </Button>
                    )}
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

      {/* View/Edit Configuration Dialog */}
      <Dialog open={showViewDialog} onOpenChange={setShowViewDialog}>
        <DialogContent className="max-w-3xl max-h-[80vh]">
          <DialogHeader>
            <DialogTitle>Edit Configuration</DialogTitle>
            <DialogDescription>
              Modify values and save, or load into active strategies
            </DialogDescription>
          </DialogHeader>
          {selectedConfig && editedGlobalConfig && (
            <ScrollArea className="max-h-[60vh] pr-4">
              <div className="space-y-6 py-4">
                {/* Configuration Info */}
                <div className="space-y-2">
                  <h3 className="font-medium text-lg text-zinc-950 dark:text-zinc-200">
                    {selectedConfig.name}
                  </h3>
                  <p className="text-xs text-zinc-500">
                    Saved {new Date(selectedConfig.createdAt).toLocaleString()}
                  </p>
                </div>

                {/* Global Configuration Note */}
                <div className="space-y-3">
                  <div className="bg-zinc-50 dark:bg-zinc-900 rounded-lg p-4 border border-zinc-300 dark:border-zinc-800">
                    <p className="text-xs text-zinc-500">
                      Note: Entry Delay, Max Concurrent Positions, and Max Capital Per Asset are global settings configured separately in the Global Configuration section.
                    </p>
                  </div>
                </div>

                {/* Asset Strategies */}
                <div className="space-y-3">
                  <h4 className="font-medium text-sm text-zinc-950 dark:text-zinc-200 uppercase tracking-wide">
                    Asset Strategies ({editedStrategies.length})
                  </h4>
                  <div className="space-y-2">
                    {editedStrategies.map((strategy: any, idx: number) => (
                      <div
                        key={idx}
                        className="bg-zinc-50 dark:bg-zinc-900 rounded-lg p-3 border border-zinc-300 dark:border-zinc-800"
                      >
                        <div className="flex items-center justify-between mb-2">
                          <h5 className="font-medium text-sm text-zinc-950 dark:text-zinc-200">{strategy.symbol}</h5>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-sm">
                          <div className="space-y-1">
                            <Label className="text-xs">Leverage</Label>
                            <Input
                              type="number"
                              value={strategy.leverage || ""}
                              onChange={(e) => {
                                const updated = [...editedStrategies];
                                updated[idx] = {...strategy, leverage: parseInt(e.target.value)};
                                setEditedStrategies(updated);
                              }}
                              className="h-7 text-xs"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Take Profit (%)</Label>
                            <Input
                              type="number"
                              step="0.1"
                              value={strategy.takeProfitPercent || ""}
                              onChange={(e) => {
                                const updated = [...editedStrategies];
                                updated[idx] = {...strategy, takeProfitPercent: e.target.value};
                                setEditedStrategies(updated);
                              }}
                              className="h-7 text-xs"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Stop Loss (%)</Label>
                            <Input
                              type="number"
                              step="0.1"
                              value={strategy.stopLossPercent || ""}
                              onChange={(e) => {
                                const updated = [...editedStrategies];
                                updated[idx] = {...strategy, stopLossPercent: e.target.value};
                                setEditedStrategies(updated);
                              }}
                              className="h-7 text-xs"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Base Position (%)</Label>
                            <Input
                              type="number"
                              step="0.1"
                              value={strategy.basePositionSizePercent || ""}
                              onChange={(e) => {
                                const updated = [...editedStrategies];
                                updated[idx] = {...strategy, basePositionSizePercent: e.target.value};
                                setEditedStrategies(updated);
                              }}
                              className="h-7 text-xs"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Max Position (%)</Label>
                            <Input
                              type="number"
                              step="0.1"
                              value={strategy.maxPositionSizePercent || ""}
                              onChange={(e) => {
                                const updated = [...editedStrategies];
                                updated[idx] = {...strategy, maxPositionSizePercent: e.target.value};
                                setEditedStrategies(updated);
                              }}
                              className="h-7 text-xs"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">DCA Multiplier</Label>
                            <Input
                              type="number"
                              step="0.1"
                              value={strategy.dcaMultiplier || ""}
                              onChange={(e) => {
                                const updated = [...editedStrategies];
                                updated[idx] = {...strategy, dcaMultiplier: e.target.value};
                                setEditedStrategies(updated);
                              }}
                              className="h-7 text-xs"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Min Percentile</Label>
                            <Input
                              type="number"
                              value={strategy.minLiquidationPercentile || ""}
                              onChange={(e) => {
                                const updated = [...editedStrategies];
                                updated[idx] = {...strategy, minLiquidationPercentile: parseInt(e.target.value)};
                                setEditedStrategies(updated);
                              }}
                              className="h-7 text-xs"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Cooldown (s)</Label>
                            <Input
                              type="number"
                              value={strategy.cooldownSeconds || ""}
                              onChange={(e) => {
                                const updated = [...editedStrategies];
                                updated[idx] = {...strategy, cooldownSeconds: parseInt(e.target.value)};
                                setEditedStrategies(updated);
                              }}
                              className="h-7 text-xs"
                            />
                          </div>
                        </div>
                        {/* Per-side strategy configuration */}
                        <div className="mt-3 pt-3 border-t border-zinc-200 dark:border-zinc-700">
                          <Label className="text-xs text-zinc-500 mb-2 block">Strategy Mode</Label>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <Label className="text-[10px] text-zinc-400">After LONG liq (price ↓)</Label>
                              <Select
                                value={strategy.longLiquidationStrategy || "reversal"}
                                onValueChange={(value) => {
                                  const updated = [...editedStrategies];
                                  updated[idx] = {...strategy, longLiquidationStrategy: value};
                                  setEditedStrategies(updated);
                                }}
                              >
                                <SelectTrigger className="h-7 text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="reversal">Reversal (go LONG ↑)</SelectItem>
                                  <SelectItem value="continuation">Continuation (go SHORT ↓)</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[10px] text-zinc-400">After SHORT liq (price ↑)</Label>
                              <Select
                                value={strategy.shortLiquidationStrategy || "reversal"}
                                onValueChange={(value) => {
                                  const updated = [...editedStrategies];
                                  updated[idx] = {...strategy, shortLiquidationStrategy: value};
                                  setEditedStrategies(updated);
                                }}
                              >
                                <SelectTrigger className="h-7 text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="reversal">Reversal (go SHORT ↓)</SelectItem>
                                  <SelectItem value="continuation">Continuation (go LONG ↑)</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                          </div>
                          {/* Per-side position sizing */}
                          <div className="grid grid-cols-2 gap-2 mt-2">
                            <div className="space-y-1">
                              <Label className="text-[10px] text-zinc-400">LONG Position % (optional)</Label>
                              <Input
                                type="number"
                                step="0.1"
                                placeholder={strategy.basePositionSizePercent || "Default"}
                                value={strategy.longBasePositionSizePercent || ""}
                                onChange={(e) => {
                                  const updated = [...editedStrategies];
                                  updated[idx] = {...strategy, longBasePositionSizePercent: e.target.value || null};
                                  setEditedStrategies(updated);
                                }}
                                className="h-7 text-xs"
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[10px] text-zinc-400">SHORT Position % (optional)</Label>
                              <Input
                                type="number"
                                step="0.1"
                                placeholder={strategy.basePositionSizePercent || "Default"}
                                value={strategy.shortBasePositionSizePercent || ""}
                                onChange={(e) => {
                                  const updated = [...editedStrategies];
                                  updated[idx] = {...strategy, shortBasePositionSizePercent: e.target.value || null};
                                  setEditedStrategies(updated);
                                }}
                                className="h-7 text-xs"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </ScrollArea>
          )}
          {!editedGlobalConfig && (
            <div className="py-8 text-center text-red-500">
              Error parsing configuration data
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setShowViewDialog(false);
                setSelectedConfig(null);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="secondary"
              onClick={() => selectedConfig && updateConfigMutation.mutate(selectedConfig.id)}
              disabled={updateConfigMutation.isPending}
            >
              {updateConfigMutation.isPending ? "Saving..." : "Save Changes"}
            </Button>
            <Button
              onClick={() => {
                setShowViewDialog(false);
                setShowLoadDialog(true);
              }}
              disabled={!selectedCredentialId}
            >
              Load
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
