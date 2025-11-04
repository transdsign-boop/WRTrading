import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Zap } from "lucide-react";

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
}

export function LiquidationFeed({ events }: LiquidationFeedProps) {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Zap className="h-5 w-5 text-primary" />
          <CardTitle>Live Liquidations</CardTitle>
        </div>
        <CardDescription>Real-time liquidation events on Aster DEX</CardDescription>
      </CardHeader>
      <CardContent>
        <ScrollArea className="h-[400px] pr-4">
          <div className="space-y-3">
            {events.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <Zap className="h-12 w-12 mx-auto mb-2 opacity-50" />
                <p>Waiting for liquidation events...</p>
                <p className="text-sm mt-1">No recent liquidations detected</p>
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
                  <p className="text-xs text-muted-foreground">
                    {new Date(event.timestamp).toLocaleTimeString()}
                  </p>
                </div>
              ))
            )}
          </div>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}
