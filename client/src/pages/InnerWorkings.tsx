import { AssetSelector } from "@/components/AssetSelector";
import { StrategyConfig } from "@/components/trading/StrategyConfig";
import { ApiKeyForm } from "@/components/ApiKeyForm";
import { ConnectionStatus } from "@/components/ConnectionStatus";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import type { InsertApiCredential } from "@shared/schema";

interface Credential {
  id: string;
  name: string;
  exchange: string;
  isActive: boolean;
  createdAt: string;
  apiKeyPreview: string;
}

export default function InnerWorkings() {
  const [activeSection, setActiveSection] = useState<"assets" | "strategy" | "settings">("assets");
  const [isLoading, setIsLoading] = useState(false);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const sections = [
    { id: "assets" as const, label: "Asset Selection" },
    { id: "strategy" as const, label: "Strategy Config" },
    { id: "settings" as const, label: "Settings" },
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

  // Check if connected (has active credentials)
  const isConnected = credentials.some(c => c.isActive);

  // Mutation to activate a credential
  const activateCredentialMutation = useMutation({
    mutationFn: async (credentialId: string) => {
      const response = await fetch(`/api/credentials/${credentialId}/activate`, {
        method: "POST",
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to activate credential");
      }
      return response.json();
    },
    onSuccess: (data) => {
      toast({
        title: "Credential Activated",
        description: data.message,
      });
      // Refresh credentials and account data
      queryClient.invalidateQueries({ queryKey: ["credentials"] });
      queryClient.invalidateQueries({ queryKey: ["account"] });
      queryClient.invalidateQueries({ queryKey: ["trading-status"] });
      queryClient.invalidateQueries({ queryKey: ["trading-positions"] });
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

      alert("Credentials saved and validated successfully!");
    } catch (error: any) {
      console.error("Error saving credentials:", error);
      alert(`Failed to save credentials: ${error.message}`);
    } finally {
      setIsLoading(false);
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
        {activeSection === "assets" && (
          <div className="space-y-8">
            <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase">
              Select Assets to Trade
            </h2>
            <AssetSelector />
          </div>
        )}

        {activeSection === "strategy" && (
          <div className="space-y-8">
            <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase">
              Configure Strategy Parameters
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
                          {cred.isActive ? (
                            <span className="text-xs px-2 py-1 rounded-full bg-lime-500/10 text-lime-400 dark:text-lime-400 light:text-black border border-lime-500/20 dark:border-lime-500/20 light:border-zinc-400">
                              Active
                            </span>
                          ) : (
                            <>
                              <span className="text-xs px-2 py-1 rounded-full bg-zinc-500/10 text-zinc-500 border border-zinc-500/20">
                                Inactive
                              </span>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => activateCredentialMutation.mutate(cred.id)}
                                disabled={activateCredentialMutation.isPending}
                                className="text-xs"
                              >
                                Activate
                              </Button>
                            </>
                          )}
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
    </div>
  );
}
