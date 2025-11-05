import { StatsCard } from "@/components/StatsCard";
import { LiquidationFeed } from "@/components/LiquidationFeed";
import { ApiKeyForm } from "@/components/ApiKeyForm";
import { AssetSelector } from "@/components/AssetSelector";
import { TradingControls } from "@/components/trading/TradingControls";
import { StrategyConfig } from "@/components/trading/StrategyConfig";
import { ActivePositions } from "@/components/trading/ActivePositions";
import { TradeHistory } from "@/components/trading/TradeHistory";
import { DollarSign, Wallet, TrendingUp, Activity, Trophy, TrendingDown } from "lucide-react";
import { useAccount, useCredentials } from "@/hooks/use-account";
import { useLiquidations } from "@/hooks/use-liquidations";
import { useEnabledAssets } from "@/hooks/use-trading-assets";
import { usePerformance } from "@/hooks/use-performance";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import type { InsertApiCredential } from "@shared/schema";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

export default function Dashboard() {
  const { data: credentials, isLoading: credentialsLoading } = useCredentials();
  const { data: account, isLoading: accountLoading, error: accountError } = useAccount();
  const { liquidations, isConnected, isLoading: liquidationsLoading } = useLiquidations();
  const { data: enabledAssets } = useEnabledAssets();
  const { data: performance } = usePerformance();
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
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-3xl font-semibold mb-2">Dashboard</h1>
          <p className="text-muted-foreground">
            Monitor your trading performance and live liquidations on Aster DEX
          </p>
        </div>
        <TradingControls />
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
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[...Array(6)].map((_, i) => (
            <Skeleton key={i} className="h-32 w-full" />
          ))}
        </div>
      ) : account ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <StatsCard
            title="Total Balance"
            value={formatCurrency(account.totalBalance)}
            change={
              account.profitPercentage !== undefined && account.profitPercentage !== null
                ? {
                    value: `${account.profitPercentage >= 0 ? '+' : ''}${account.profitPercentage.toFixed(2)}% from start`,
                    isPositive: account.profitPercentage >= 0,
                  }
                : undefined
            }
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
          <StatsCard
            title="Total Wins"
            value={performance?.totalWins.toString() ?? "0"}
            change={
              performance?.winRate
                ? {
                    value: `${performance.winRate.toFixed(0)}% Win Rate`,
                    isPositive: true,
                  }
                : undefined
            }
            icon={Trophy}
          />
          <StatsCard
            title="Total Losses"
            value={performance?.totalLosses.toString() ?? "0"}
            change={
              performance?.totalRealizedPnl !== undefined
                ? {
                    value: formatCurrency(performance.totalRealizedPnl.toString()),
                    isPositive: performance.totalRealizedPnl >= 0,
                  }
                : undefined
            }
            icon={TrendingDown}
          />
        </div>
      ) : null}

      {/* Trading Tabs */}
      <Tabs defaultValue="liquidations" className="space-y-4">
        <TabsList className="grid w-full grid-cols-2 lg:grid-cols-5">
          <TabsTrigger value="liquidations">Liquidations</TabsTrigger>
          <TabsTrigger value="assets">Asset Selection</TabsTrigger>
          <TabsTrigger value="strategy">Strategy Config</TabsTrigger>
          <TabsTrigger value="positions">Active Positions</TabsTrigger>
          <TabsTrigger value="history">Trade History</TabsTrigger>
        </TabsList>

        <TabsContent value="liquidations" className="space-y-4">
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
            enabledAssets={enabledAssets}
          />
        </TabsContent>

        <TabsContent value="assets" className="space-y-4">
          <AssetSelector />
        </TabsContent>

        <TabsContent value="strategy" className="space-y-4">
          <StrategyConfig />
        </TabsContent>

        <TabsContent value="positions" className="space-y-4">
          <ActivePositions />
        </TabsContent>

        <TabsContent value="history" className="space-y-4">
          <TradeHistory />
        </TabsContent>
      </Tabs>
    </div>
  );
}
