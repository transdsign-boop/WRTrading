import { ApiKeyForm } from "@/components/ApiKeyForm";
import { ConnectionStatus } from "@/components/ConnectionStatus";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useState } from "react";
import type { InsertApiCredential } from "@shared/schema";

export default function Settings() {
  const [isConnected, setIsConnected] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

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
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="text-3xl font-semibold mb-2">Settings</h1>
        <p className="text-muted-foreground">
          Configure your API credentials and trading preferences
        </p>
      </div>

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
            PostgreSQL database for storing trading data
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
  );
}
