import { StatsCard } from "@/components/StatsCard";
import { LiquidationFeed } from "@/components/LiquidationFeed";
import { ApiKeyForm } from "@/components/ApiKeyForm";
import { DollarSign, Wallet, TrendingUp, Activity } from "lucide-react";
import { useAccount, useCredentials } from "@/hooks/use-account";
import { useLiquidations } from "@/hooks/use-liquidations";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import type { InsertApiCredential } from "@shared/schema";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

export default function Dashboard() {
  const { data: credentials, isLoading: credentialsLoading } = useCredentials();
  const { data: account, isLoading: accountLoading, error: accountError } = useAccount();
  const { liquidations, isConnected, isLoading: liquidationsLoading } = useLiquidations();
  const { toast } = useToast();
  const [isSaving, setIsSaving] = useState(false);
  const queryClient = useQueryClient();

  const hasCredentials = credentials && credentials.length > 0;

  const handleSubmitCredentials = async (data: InsertApiCredential) => {
    setIsSaving(true);
    try {
      const response = await fetch("/api/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to save credentials");
      }

      toast({
        title: "Success",
        description: "API credentials saved and validated successfully",
      });

      // Refetch credentials and account data
      queryClient.invalidateQueries({ queryKey: ["credentials"] });
      queryClient.invalidateQueries({ queryKey: ["account"] });
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  // Show loading state
  if (credentialsLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-20 w-full" />
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-32 w-full" />
          ))}
        </div>
      </div>
    );
  }

  // Show API key form if no credentials
  if (!hasCredentials) {
    return (
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="text-center space-y-2">
          <h1 className="text-3xl font-semibold">Welcome to Aster Trade Pro</h1>
          <p className="text-muted-foreground">
            Connect your Aster DEX account to start monitoring your trading activity
          </p>
        </div>
        <ApiKeyForm onSubmit={handleSubmitCredentials} isLoading={isSaving} />
        <Card>
          <CardHeader>
            <CardTitle>How to get your API keys</CardTitle>
            <CardDescription>
              Follow these steps to create API credentials on Aster DEX
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>1. Log in to your Aster DEX account</p>
            <p>2. Navigate to API Management in your account settings</p>
            <p>3. Create a new API key with "Read" permissions</p>
            <p>4. Copy both the API Key and API Secret</p>
            <p>5. Paste them into the form above</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Format numbers for display
  const formatCurrency = (value: string) => {
    const num = parseFloat(value);
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
  };

  const formatPnl = (value: string) => {
    const num = parseFloat(value);
    const formatted = formatCurrency(String(Math.abs(num)));
    return num >= 0 ? `+${formatted}` : `-${formatted}`;
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold mb-2">Dashboard</h1>
        <p className="text-muted-foreground">
          Monitor your trading performance and live liquidations on Aster DEX
        </p>
      </div>

      {accountError ? (
        <Card className="border-destructive">
          <CardHeader>
            <CardTitle className="text-destructive">Connection Error</CardTitle>
            <CardDescription>
              Unable to fetch account information. Please check your API credentials.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : accountLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-32 w-full" />
          ))}
        </div>
      ) : account ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatsCard
            title="Total Balance"
            value={formatCurrency(account.totalBalance)}
            icon={Wallet}
          />
          <StatsCard
            title="Available Balance"
            value={formatCurrency(account.availableBalance)}
            icon={DollarSign}
          />
          <StatsCard
            title="Unrealized P&L"
            value={formatPnl(account.totalPnl)}
            change={{
              value: formatPnl(account.totalPnl),
              isPositive: parseFloat(account.totalPnl) >= 0,
            }}
            icon={TrendingUp}
          />
          <StatsCard
            title="Open Positions"
            value={account.positions.length.toString()}
            icon={Activity}
          />
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {account && account.positions.length > 0 && (
          <div className="lg:col-span-2">
            <Card>
              <CardHeader>
                <CardTitle>Open Positions</CardTitle>
                <CardDescription>Your current active positions</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {account.positions.map((position, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between p-3 rounded-lg bg-muted/50"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="font-semibold font-mono">{position.symbol}</p>
                          <span
                            className={`text-xs px-2 py-0.5 rounded ${
                              position.side === "LONG"
                                ? "bg-green-500/20 text-green-500"
                                : "bg-red-500/20 text-red-500"
                            }`}
                          >
                            {position.side}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {position.leverage}x
                          </span>
                        </div>
                        <p className="text-sm text-muted-foreground mt-1">
                          Amount: {position.amount} | Entry: ${position.entryPrice}
                        </p>
                      </div>
                      <div className="text-right">
                        <p
                          className={`font-semibold ${
                            parseFloat(position.pnl) >= 0
                              ? "text-green-500"
                              : "text-red-500"
                          }`}
                        >
                          {formatPnl(position.pnl)}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          Mark: ${position.markPrice}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        )}
        <div className={account?.positions.length ? "lg:col-span-1" : "lg:col-span-3"}>
          <LiquidationFeed
            events={liquidations.map((l) => ({
              id: l.id || String(l.timestamp),
              pair: l.pair,
              side: l.side,
              amount: l.amount,
              price: l.price,
              timestamp: l.timestamp,
            }))}
            isLoading={liquidationsLoading}
            isConnected={isConnected}
          />
        </div>
      </div>
    </div>
  );
}
