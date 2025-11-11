import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TrendingUp, TrendingDown } from "lucide-react";

interface Trade {
  id: string;
  pair: string;
  side: "buy" | "sell";
  amount: string;
  price: string;
  pnl?: string;
  status: string;
  executedAt: Date;
}

interface TradesListProps {
  trades: Trade[];
}

export function TradesList({ trades }: TradesListProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent Trades</CardTitle>
        <CardDescription className="dark:text-gray-300">Your latest counter-trade executions</CardDescription>
      </CardHeader>
      <CardContent>
        <ScrollArea className="h-[400px] pr-4">
          <div className="space-y-4">
            {trades.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground dark:text-gray-300">
                <p>No trades executed yet</p>
                <p className="text-sm mt-1">Start trading to see your history</p>
              </div>
            ) : (
              trades.map((trade) => (
                <div
                  key={trade.id}
                  className="flex items-center justify-between p-4 rounded-lg border hover-elevate"
                  data-testid={`trade-item-${trade.id}`}
                >
                  <div className="flex items-start gap-3 flex-1">
                    <div
                      className={`p-2 rounded-lg ${
                        trade.side === "buy"
                          ? "bg-green-500/10"
                          : "bg-red-500/10"
                      }`}
                    >
                      {trade.side === "buy" ? (
                        <TrendingUp className="h-4 w-4 text-green-500" />
                      ) : (
                        <TrendingDown className="h-4 w-4 text-red-500" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <p className="font-semibold font-mono dark:text-white">{trade.pair}</p>
                        <Badge
                          variant={trade.side === "buy" ? "default" : "secondary"}
                          className="uppercase text-xs dark:text-white"
                        >
                          {trade.side}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-4 text-sm text-muted-foreground dark:text-gray-300">
                        <span className="font-mono">{trade.amount}</span>
                        <span>@</span>
                        <span className="font-mono">${trade.price}</span>
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    {trade.pnl && (
                      <p
                        className={`font-mono font-semibold ${
                          parseFloat(trade.pnl) >= 0
                            ? "text-green-500"
                            : "text-red-500"
                        }`}
                      >
                        {parseFloat(trade.pnl) >= 0 ? "+" : ""}
                        ${trade.pnl}
                      </p>
                    )}
                    <p className="text-xs mt-1 text-muted-foreground dark:text-gray-200">
                      {new Date(trade.executedAt).toLocaleTimeString()}
                    </p>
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
