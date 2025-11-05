import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RefreshCw, TrendingUp, TrendingDown } from "lucide-react";
import { formatDistanceToNow } from "date-fns";

interface Trade {
  id: string;
  positionId: string | null;
  tradeType: string;
  side: string;
  symbol: string;
  price: string;
  size: string;
  costUsd: string;
  leverage: number | null;
  status: string;
  executedAt: string;
}

export function TradeHistory() {
  const [filterType, setFilterType] = useState<string>("all");

  const { data: trades = [], isLoading } = useQuery<Trade[]>({
    queryKey: ["trading-trades", filterType],
    queryFn: async () => {
      const url =
        filterType === "all"
          ? "/api/trading/trades?limit=100"
          : `/api/trading/trades?type=${filterType}&limit=100`;
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch trades");
      return res.json();
    },
    refetchInterval: 10000, // Refresh every 10 seconds
  });

  const formatPrice = (price: string | number): string => {
    const num = typeof price === "string" ? parseFloat(price) : price;
    if (num >= 1) return num.toFixed(2);
    if (num >= 0.01) return num.toFixed(4);
    return num.toFixed(6);
  };

  const getTradeTypeBadge = (type: string) => {
    const variants: Record<string, { variant: any; label: string }> = {
      ENTRY: { variant: "default", label: "Entry" },
      DCA: { variant: "secondary", label: "DCA" },
      TAKE_PROFIT: { variant: "outline", label: "Take Profit" },
      STOP_LOSS: { variant: "destructive", label: "Stop Loss" },
      MANUAL: { variant: "outline", label: "Manual" },
      EMERGENCY: { variant: "destructive", label: "Emergency" },
    };

    const config = variants[type] || { variant: "outline", label: type };
    return (
      <Badge variant={config.variant as any}>
        {config.label}
      </Badge>
    );
  };

  if (isLoading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-12">
          <RefreshCw className="h-8 w-8 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  const entriesCount = trades.filter((t) => t.tradeType === "ENTRY").length;
  const exitsCount = trades.filter((t) =>
    ["TAKE_PROFIT", "STOP_LOSS", "MANUAL", "EMERGENCY"].includes(t.tradeType)
  ).length;
  const dcaCount = trades.filter((t) => t.tradeType === "DCA").length;
  const totalVolume = trades.reduce(
    (sum, t) => sum + parseFloat(t.costUsd),
    0
  );

  return (
    <div className="space-y-6">
      {/* Summary Cards */}
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Total Trades</CardDescription>
            <CardTitle className="text-3xl font-bold">
              {trades.length}
            </CardTitle>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Entries / Exits</CardDescription>
            <CardTitle className="text-3xl font-bold">
              <span className="text-green-500">{entriesCount}</span>
              <span className="text-muted-foreground"> / </span>
              <span className="text-red-500">{exitsCount}</span>
            </CardTitle>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>DCA Trades</CardDescription>
            <CardTitle className="text-3xl font-bold">{dcaCount}</CardTitle>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Total Volume</CardDescription>
            <CardTitle className="text-3xl font-bold">
              ${totalVolume.toFixed(0)}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      {/* Trades Table */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle>Trade History</CardTitle>
              <CardDescription>
                All executed trades and position updates
              </CardDescription>
            </div>
            <Select value={filterType} onValueChange={setFilterType}>
              <SelectTrigger className="w-[180px]">
                <SelectValue placeholder="Filter by type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Trades</SelectItem>
                <SelectItem value="ENTRY">Entries</SelectItem>
                <SelectItem value="DCA">DCA</SelectItem>
                <SelectItem value="TAKE_PROFIT">Take Profit</SelectItem>
                <SelectItem value="STOP_LOSS">Stop Loss</SelectItem>
                <SelectItem value="MANUAL">Manual Close</SelectItem>
                <SelectItem value="EMERGENCY">Emergency</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {trades.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">
              No trades found
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Time</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Symbol</TableHead>
                    <TableHead>Side</TableHead>
                    <TableHead>Price</TableHead>
                    <TableHead>Size</TableHead>
                    <TableHead>Cost</TableHead>
                    <TableHead>Leverage</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {trades.map((trade) => {
                    const isEntry = trade.tradeType === "ENTRY" || trade.tradeType === "DCA";

                    return (
                      <TableRow key={trade.id}>
                        <TableCell className="text-xs text-muted-foreground">
                          {formatDistanceToNow(new Date(trade.executedAt), {
                            addSuffix: true,
                          })}
                        </TableCell>
                        <TableCell>{getTradeTypeBadge(trade.tradeType)}</TableCell>
                        <TableCell className="font-semibold">
                          {trade.symbol}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              trade.side === "BUY" ? "default" : "secondary"
                            }
                          >
                            {trade.side}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-mono text-sm">
                          ${formatPrice(trade.price)}
                        </TableCell>
                        <TableCell className="font-mono text-sm">
                          {parseFloat(trade.size).toFixed(4)}
                        </TableCell>
                        <TableCell className="font-mono">
                          <div
                            className={
                              isEntry ? "text-red-500" : "text-green-500"
                            }
                          >
                            {isEntry ? (
                              <TrendingDown className="h-3 w-3 inline mr-1" />
                            ) : (
                              <TrendingUp className="h-3 w-3 inline mr-1" />
                            )}
                            ${parseFloat(trade.costUsd).toFixed(2)}
                          </div>
                        </TableCell>
                        <TableCell>
                          {trade.leverage && (
                            <Badge variant="outline">{trade.leverage}x</Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              trade.status === "executed" ? "default" : "secondary"
                            }
                          >
                            {trade.status}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
