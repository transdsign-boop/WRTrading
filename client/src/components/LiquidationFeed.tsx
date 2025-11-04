import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Zap, Database, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useToast } from "@/hooks/use-toast";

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
}

export function LiquidationFeed({ events, isLoading, isConnected, onRefresh }: LiquidationFeedProps) {
  const [isFetching, setIsFetching] = useState(false);
  const { toast } = useToast();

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
              events.map((event) => (
                <div
                  key={event.id}
                  className="flex items-center justify-between p-3 rounded-lg bg-muted/50 hover-elevate"
                  data-testid={`liquidation-${event.id}`}
                >
                  <div className="flex items-center gap-3 flex-1">
                    <div className="p-2 bg-primary/10 rounded-lg">
                      <Zap className="h-4 w-4 text-primary" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-semibold font-mono text-sm">
                          {event.pair}
                        </p>
                        <Badge
                          variant={event.side === "long" ? "default" : "secondary"}
                          className="text-xs"
                        >
                          {event.side}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground font-mono mt-0.5">
                        {event.amount} @ ${event.price}
                      </p>
                    </div>
                  </div>
                  <div className="text-xs text-muted-foreground text-right">
                    <p className="font-mono">{new Date(event.timestamp).toLocaleDateString()}</p>
                    <p className="font-mono">{new Date(event.timestamp).toLocaleTimeString()}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}
