import { StrategyConfig } from "@/components/trading/StrategyConfig";
import { ApiKeyForm } from "@/components/ApiKeyForm";
import { ConnectionStatus } from "@/components/ConnectionStatus";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import type { InsertApiCredential } from "@shared/schema";
import { Edit2, Trash2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface Credential {
  id: string;
  name: string;
  exchange: string;
  isActive: boolean;
  createdAt: string;
  apiKeyPreview: string;
}

export default function InnerWorkings() {
  const [activeSection, setActiveSection] = useState<"strategy" | "settings">("strategy");
  const [isLoading, setIsLoading] = useState(false);
  const [editingCredential, setEditingCredential] = useState<Credential | null>(null);
  const [editForm, setEditForm] = useState({ name: "", apiKey: "", apiSecret: "" });
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const sections = [
    { id: "strategy" as const, label: "Strategy Config" },
    { id: "settings" as const, label: "API Settings" },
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
                        className="flex items-center justify-between p-3 border border-zinc-800 dark:border-zinc-800 light:border-zinc-400 rounded-lg"
                      >
                        <div className="space-y-1">
                          <div className="font-medium text-zinc-200 dark:text-zinc-200 light:text-zinc-950">{cred.name}</div>
                          <div className="text-xs text-zinc-500 dark:text-zinc-500 light:text-zinc-600 font-mono">
                            {cred.apiKeyPreview}
                          </div>
                          <div className="text-xs text-zinc-600 dark:text-zinc-600 light:text-zinc-950">
                            Added {new Date(cred.createdAt).toLocaleDateString()}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs px-2 py-1 rounded-full bg-lime-500/10 text-lime-400 dark:text-lime-400 light:text-black border border-lime-500/20 dark:border-lime-500/20 light:border-zinc-400">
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
    </div>
  );
}
