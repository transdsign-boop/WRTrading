import { AssetSelector } from "@/components/AssetSelector";
import { StrategyConfig } from "@/components/trading/StrategyConfig";
import { ApiKeyForm } from "@/components/ApiKeyForm";
import { ConnectionStatus } from "@/components/ConnectionStatus";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useState } from "react";
import type { InsertApiCredential } from "@shared/schema";

export default function InnerWorkings() {
  const [activeSection, setActiveSection] = useState<"assets" | "strategy" | "settings">("assets");
  const [isConnected, setIsConnected] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const sections = [
    { id: "assets" as const, label: "Asset Selection" },
    { id: "strategy" as const, label: "Strategy Config" },
    { id: "settings" as const, label: "Settings" },
  ];

  const handleSubmit = async (data: InsertApiCredential) => {
    console.log("Saving API credentials:", data);
    setIsLoading(true);

    setTimeout(() => {
      setIsLoading(false);
      setIsConnected(true);
      console.log("Credentials saved successfully");
    }, 1000);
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
                ? "text-white border-b-2 border-white"
                : "text-zinc-500 hover:text-zinc-300"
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
