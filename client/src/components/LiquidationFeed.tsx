import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Zap, Database, RefreshCw, TrendingUp } from "lucide-react";
import { useState, useEffect } from "react";
import { useToast } from "@/hooks/use-toast";

interface Percentiles {
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  p95: number;
  p99: number;
  min: number;
  max: number;
  count: number;
}

interface LiquidationEvent {
  id: string;
  pair: string;
  side: string;
  amount: string;
  price: string;
  timestamp: Date;
}

interface LiquidationFeedProps {
  events: LiquidationEvent[];
  isLoading?: boolean;
  isConnected?: boolean;
  onRefresh?: () => void;
  enabledAssets?: string[];
}

export function LiquidationFeed({ events, isLoading, isConnected, onRefresh, enabledAssets = [] }: LiquidationFeedProps) {
  const [isFetching, setIsFetching] = useState(false);
  const [percentiles, setPercentiles] = useState<Percentiles | null>(null);
  const { toast } = useToast();

  // Fetch percentiles on mount and every 5 minutes
  useEffect(() => {
    const fetchPercentiles = async () => {
      try {
        const response = await fetch("/api/liquidations/percentiles");
        if (response.ok) {
          const data = await response.json();
          setPercentiles(data);
        }
      } catch (error) {
        console.error("Failed to fetch percentiles:", error);
      }
    };

    fetchPercentiles();
    const interval = setInterval(fetchPercentiles, 5 * 60 * 1000); // Every 5 minutes

    return () => clearInterval(interval);
  }, []);

  // Calculate exact percentile for a liquidation using interpolation
  const getPercentile = (amount: string, price: string): { percentile: number; label: string; color: string } | null => {
    if (!percentiles) return null;

    const value = parseFloat(amount) * parseFloat(price);
    if (isNaN(value)) return null;

    let percentile: number;
    let color: string;

    // Calculate exact percentile by interpolating between known percentiles
    if (value >= percentiles.p99) {
      // Between p99 and max
      const range = percentiles.max - percentiles.p99;
      const position = value - percentiles.p99;
      percentile = range > 0 ? Math.min(99 + (position / range), 100) : 99;
      color = "destructive";
    } else if (value >= percentiles.p95) {
      // Between p95 and p99
      const range = percentiles.p99 - percentiles.p95;
      const position = value - percentiles.p95;
      percentile = range > 0 ? 95 + (position / range) * 4 : 95;
      color = "destructive";
    } else if (value >= percentiles.p90) {
      // Between p90 and p95
      const range = percentiles.p95 - percentiles.p90;
      const position = value - percentiles.p90;
      percentile = range > 0 ? 90 + (position / range) * 5 : 90;
      color = "default";
    } else if (value >= percentiles.p75) {
      // Between p75 and p90
      const range = percentiles.p90 - percentiles.p75;
      const position = value - percentiles.p75;
      percentile = range > 0 ? 75 + (position / range) * 15 : 75;
      color = "default";
    } else if (value >= percentiles.p50) {
      // Between p50 and p75
      const range = percentiles.p75 - percentiles.p50;
      const position = value - percentiles.p50;
      percentile = range > 0 ? 50 + (position / range) * 25 : 50;
      color = "secondary";
    } else if (value >= percentiles.p25) {
      // Between p25 and p50
      const range = percentiles.p50 - percentiles.p25;
      const position = value - percentiles.p25;
      percentile = range > 0 ? 25 + (position / range) * 25 : 25;
      color = "outline";
    } else if (value >= percentiles.p10) {
      // Between p10 and p25
      const range = percentiles.p25 - percentiles.p10;
      const position = value - percentiles.p10;
      percentile = range > 0 ? 10 + (position / range) * 15 : 10;
      color = "outline";
    } else {
      // Between min and p10
      const range = percentiles.p10 - percentiles.min;
      const position = value - percentiles.min;
      percentile = range > 0 ? (position / range) * 10 : 0;
      color = "outline";
    }

    // Round to 1 decimal place
    percentile = Math.round(percentile * 10) / 10;

    return {
      percentile,
      label: `${percentile.toFixed(1)}%`,
      color,
    };
  };

  const handleFetchHistorical = async () => {
    setIsFetching(true);
    try {
      const response = await fetch("/api/liquidations/fetch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit: 100 }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to fetch liquidations");
      }

      const result = await response.json();
      toast({
        title: "Liquidations Fetched",
        description: `Fetched ${result.fetched} liquidations, stored ${result.stored} new ones`,
      });

      // Refresh the list
      if (onRefresh) {
        onRefresh();
      } else {
        window.location.reload();
      }
    } catch (error: any) {
      console.error("Fetch error:", error);
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setIsFetching(false);
    }
  };

  const handleSeedTestData = async () => {
    setIsFetching(true);
    try {
      const response = await fetch("/api/liquidations/seed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });

      if (!response.ok) {
        throw new Error("Failed to seed test data");
      }

      const result = await response.json();
      toast({
        title: "Test Data Added",
        description: `Seeded ${result.seeded} test liquidations`,
      });

      // Refresh the list
      setTimeout(() => {
        window.location.reload();
      }, 500);
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setIsFetching(false);
    }
  };

  const handleTestApi = async () => {
    setIsFetching(true);
    try {
      const response = await fetch("/api/liquidations/test-api");

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to test API");
      }

      const result = await response.json();
      console.log("API Test Result:", result);

      if (result.publicResponse) {
        toast({
          title: "API Test Complete",
          description: `Public endpoint returned: ${JSON.stringify(result.publicResponse).substring(0, 100)}... (check console for full response)`,
        });
      } else {
        toast({
          title: "API Test Complete",
          description: `Authenticated endpoint returned ${result.count} liquidations (check console)`,
        });
      }
    } catch (error: any) {
      console.error("API test error:", error);
      toast({
        title: "API Test Error",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setIsFetching(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Zap className="h-5 w-5 text-primary" />
            <CardTitle>Live Liquidations</CardTitle>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleFetchHistorical}
              disabled={isFetching}
              className="h-8 px-2"
            >
              <RefreshCw className={`h-3 w-3 ${isFetching ? "animate-spin" : ""}`} />
            </Button>
            {isConnected && (
              <Badge variant="default" className="gap-1">
                <div className="h-2 w-2 rounded-full bg-green-500 animate-pulse" />
                <span className="text-xs">Live</span>
              </Badge>
            )}
            <Badge variant="secondary" className="font-mono">
              {events.length}
            </Badge>
          </div>
        </div>
        <CardDescription className="flex items-center justify-between">
          <span className="flex items-center gap-2">
            <Database className="h-3 w-3" />
            Historical + real-time liquidations from Aster DEX
          </span>
          {events.length === 0 && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleTestApi}
                disabled={isFetching}
                className="h-7 text-xs"
              >
                Test API
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleSeedTestData}
                disabled={isFetching}
                className="h-7 text-xs"
              >
                Add Mock Data
              </Button>
            </div>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ScrollArea className="h-[400px] pr-4">
          <div className="space-y-3">
            {isLoading ? (
              <div className="space-y-3">
                {[...Array(5)].map((_, i) => (
                  <Skeleton key={i} className="h-16 w-full" />
                ))}
              </div>
            ) : events.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <Zap className="h-12 w-12 mx-auto mb-2 opacity-50" />
                <p>No liquidation events found</p>
                <p className="text-sm mt-1">
                  {isConnected
                    ? "Waiting for new liquidations..."
                    : "Connect your API to see liquidations"}
                </p>
              </div>
            ) : (
              events.map((event) => {
                const isEnabledForTrading = enabledAssets.includes(event.pair);
                const percentileData = getPercentile(event.amount, event.price);
                const usdValue = parseFloat(event.amount) * parseFloat(event.price);

                return (
                  <div
                    key={event.id}
                    className={`flex items-center justify-between p-3 rounded-lg transition-all ${
                      isEnabledForTrading
                        ? "bg-primary/10 border-2 border-primary/30 shadow-sm hover:shadow-md hover:border-primary/50"
                        : "bg-muted/50 border-2 border-transparent hover:bg-muted/70"
                    }`}
                    data-testid={`liquidation-${event.id}`}
                  >
                    <div className="flex items-center gap-3 flex-1">
                      <div className={`p-2 rounded-lg ${
                        isEnabledForTrading ? "bg-primary/20" : "bg-primary/10"
                      }`}>
                        {isEnabledForTrading ? (
                          <TrendingUp className="h-4 w-4 text-primary" />
                        ) : (
                          <Zap className="h-4 w-4 text-primary" />
                        )}
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className={`font-semibold font-mono text-sm ${
                            isEnabledForTrading ? "text-primary" : ""
                          }`}>
                            {event.pair}
                          </p>
                          <Badge
                            variant={event.side === "long" ? "default" : "secondary"}
                            className="text-xs"
                          >
                            {event.side}
                          </Badge>
                          {isEnabledForTrading && (
                            <Badge
                              variant="default"
                              className="text-xs bg-primary"
                            >
                              Trading
                            </Badge>
                          )}
                          {percentileData && (
                            <Badge
                              variant={percentileData.color as any}
                              className="text-xs font-bold"
                            >
                              {percentileData.label}
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground font-mono mt-0.5">
                          {event.amount} @ ${event.price}
                        </p>
                        {!isNaN(usdValue) && (
                          <p className="text-xs text-muted-foreground font-mono">
                            ≈ ${usdValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="text-xs text-muted-foreground text-right">
                      <p className="font-mono">{new Date(event.timestamp).toLocaleDateString()}</p>
                      <p className="font-mono">{new Date(event.timestamp).toLocaleTimeString()}</p>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}
