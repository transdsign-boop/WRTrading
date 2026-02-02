import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { useCredentialContext } from "@/lib/credential-context";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { X, TrendingUp, TrendingDown, RefreshCw } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

interface Position {
  id: string;
  symbol: string;
  side: string;
  entryPrice: string;
  currentPrice: string;
  currentSize: string;
  totalCostUsd: string;
  leverage: number;
  marginType: string;
  takeProfitPrice: string;
  stopLossPrice: string;
  unrealizedPnl: string;
  status: string;
  createdAt: string;
}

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
  executedAt: string;
}

interface PositionStats {
  totalOpenPositions: number;
  totalCapitalDeployed: number;
  totalUnrealizedPnl: number;
  winningPositions: number;
  losingPositions: number;
}

interface TradingConfig {
  enabled: boolean;
  hedgeModeEnabled: boolean;
  maxConcurrentPositions: number;
  maxCapitalPerAssetPercent: string;
}

interface AccountInfo {
  totalBalance: string;
  availableBalance: string;
  totalPnl: string;
}

export function ActivePositions() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { selectedCredentialId } = useCredentialContext();

  const { data: positions = [], isLoading } = useQuery<Position[]>({
    queryKey: ["trading-positions", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/positions?status=OPEN&credentialId=${selectedCredentialId}`
        : "/api/trading/positions?status=OPEN";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch positions");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 15000, // Refresh every 15 seconds
  });

  const { data: stats } = useQuery<PositionStats>({
    queryKey: ["trading-stats", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/stats?credentialId=${selectedCredentialId}`
        : "/api/trading/stats";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch stats");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 20000,
  });

  const { data: allTrades = [] } = useQuery<Trade[]>({
    queryKey: ["trading-trades-open", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/trades?positionStatus=OPEN&credentialId=${selectedCredentialId}`
        : "/api/trading/trades?positionStatus=OPEN";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch trades");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 20000,
  });

  const { data: tradingConfig } = useQuery<TradingConfig>({
    queryKey: ["trading-config", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/config?credentialId=${selectedCredentialId}`
        : "/api/trading/config";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch trading config");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 15000,
  });

  const { data: accountInfo } = useQuery<AccountInfo>({
    queryKey: ["account-info", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/account?credentialId=${selectedCredentialId}`
        : "/api/account";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch account info");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 15000,
  });

  const closePositionMutation = useMutation({
    mutationFn: async (positionId: string) => {
      const res = await fetch(`/api/trading/positions/${positionId}/close`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Failed to close position");
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: "Position Closed",
        description: "Position has been closed at market price",
      });
      queryClient.invalidateQueries({ queryKey: ["trading-positions", selectedCredentialId] });
      queryClient.invalidateQueries({ queryKey: ["trading-stats", selectedCredentialId] });
      queryClient.invalidateQueries({ queryKey: ["trading-trades"] });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const closeAllMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/trading/positions/close-all", {
        method: "POST",
      });
      if (!res.ok) throw new Error("Failed to close all positions");
      return res.json();
    },
    onSuccess: (data: { closedCount: number; errors: string[] }) => {
      toast({
        title: "Positions Closed",
        description: `${data.closedCount} position(s) closed successfully`,
      });
      if (data.errors.length > 0) {
        toast({
          title: "Some Errors Occurred",
          description: data.errors.join(", "),
          variant: "destructive",
        });
      }
      queryClient.invalidateQueries({ queryKey: ["trading-positions", selectedCredentialId] });
      queryClient.invalidateQueries({ queryKey: ["trading-stats", selectedCredentialId] });
    },
  });

  const calculatePnLPercent = (pnl: string, cost: string): number => {
    const pnlNum = parseFloat(pnl);
    const costNum = parseFloat(cost);
    if (costNum === 0) return 0;
    return (pnlNum / costNum) * 100;
  };

  const formatPrice = (price: string | number): string => {
    const num = typeof price === "string" ? parseFloat(price) : price;
    if (num >= 1) return num.toFixed(2);
    if (num >= 0.01) return num.toFixed(4);
    return num.toFixed(6);
  };

  const getTradingStatus = (): { emoji: string; status: string; reason: string | null } => {
    // Check if trading is disabled
    if (!tradingConfig?.enabled) {
      return {
        emoji: "😴",
        status: "TRADES BLOCKED",
        reason: "Trading is disabled in account settings"
      };
    }

    // Check if account has very low balance
    const availableBalance = accountInfo ? parseFloat(accountInfo.availableBalance) : 0;
    if (availableBalance < 10) {
      return {
        emoji: "💸",
        status: "TRADES BLOCKED",
        reason: `Insufficient balance ($${availableBalance.toFixed(2)} available)`
      };
    }

    // Check if max positions reached
    const maxPositions = tradingConfig?.maxConcurrentPositions ?? 5;
    const currentPositions = stats?.totalOpenPositions ?? 0;
    if (currentPositions >= maxPositions) {
      return {
        emoji: "🔒",
        status: "TRADES BLOCKED",
        reason: `Max positions reached (${currentPositions}/${maxPositions})`
      };
    }

    // All good - trades allowed
    return {
      emoji: "🤖",
      status: "TRADES ALLOWED",
      reason: null
    };
  };

  const tradingStatus = getTradingStatus();

  if (isLoading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-12">
          <RefreshCw className="h-8 w-8 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Summary Cards */}
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Open Positions</CardDescription>
            <CardTitle className="text-3xl font-bold">
              {stats?.totalOpenPositions ?? 0}
            </CardTitle>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Capital Deployed</CardDescription>
            <CardTitle className="text-3xl font-bold">
              ${(stats?.totalCapitalDeployed ?? 0).toFixed(0)}
            </CardTitle>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Total P&L</CardDescription>
            <CardTitle
              className={`text-3xl font-bold ${
                (stats?.totalUnrealizedPnl ?? 0) >= 0
                  ? "text-green-500"
                  : "text-red-500"
              }`}
            >
              ${(stats?.totalUnrealizedPnl ?? 0).toFixed(2)}
            </CardTitle>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Win/Loss</CardDescription>
            <CardTitle className="text-3xl font-bold">
              <span className="text-green-500">{stats?.winningPositions ?? 0}</span>
              <span className="text-muted-foreground"> / </span>
              <span className="text-red-500">{stats?.losingPositions ?? 0}</span>
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      {/* Positions Table */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div>
                <CardTitle>Active Positions</CardTitle>
                <CardDescription>
                  Real-time view of all open positions from exchange
                </CardDescription>
              </div>
              <div className="flex items-center gap-2 ml-4">
                <div className="text-2xl">
                  {tradingConfig?.enabled ? "🤖" : "😴"}
                </div>
                <div className="flex flex-col">
                  <Badge variant={tradingConfig?.enabled ? "default" : "secondary"} className="font-mono">
                    {tradingConfig?.enabled ? "TRADES ALLOWED" : "TRADES BLOCKED"}
                  </Badge>
                  {!tradingConfig?.enabled && (
                    <span className="text-xs text-muted-foreground mt-1">
                      Trading is disabled in account settings
                    </span>
                  )}
                </div>
              </div>
            </div>
            {positions.length > 0 && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="destructive" size="sm">
                    Close All Positions
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Close All Positions?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This will close all {positions.length} open position(s) at
                      market price. This action cannot be undone.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={() => closeAllMutation.mutate()}
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    >
                      Close All
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {positions.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">
              No open positions
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Symbol</TableHead>
                    <TableHead>Side</TableHead>
                    <TableHead>Entry</TableHead>
                    <TableHead>Current</TableHead>
                    <TableHead>Size</TableHead>
                    <TableHead>Leverage</TableHead>
                    <TableHead>TP / SL</TableHead>
                    <TableHead>P&L</TableHead>
                    <TableHead>P&L %</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {positions.map((position) => {
                    const pnl = parseFloat(position.unrealizedPnl);
                    const pnlPercent = calculatePnLPercent(
                      position.unrealizedPnl,
                      position.totalCostUsd
                    );
                    const isProfit = pnl >= 0;

                    // Calculate TP/SL percentage from ENTRY price (to verify strategy settings)
                    const entryPrice = parseFloat(position.entryPrice);
                    const tpPrice = parseFloat(position.takeProfitPrice);
                    const slPrice = parseFloat(position.stopLossPrice);

                    const tpPercent = ((tpPrice - entryPrice) / entryPrice) * 100;
                    const slPercent = Math.abs((slPrice - entryPrice) / entryPrice) * 100;

                    // Get entry trades for this position (ENTRY and DCA)
                    // Now filtered by open position status from API
                    // Also filter out invalid trades with zero size or price
                    const positionTrades = allTrades.filter(
                      (t) =>
                        t.positionId === position.id &&
                        (t.tradeType === "ENTRY" || t.tradeType === "DCA") &&
                        parseFloat(t.size) > 0 &&
                        parseFloat(t.price) > 0
                    ).sort((a, b) => new Date(a.executedAt).getTime() - new Date(b.executedAt).getTime());

                    return (
                      <>
                      <TableRow key={position.id}>
                        <TableCell className="font-semibold">
                          {position.symbol}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              position.side === "LONG" ? "default" : "secondary"
                            }
                          >
                            {position.side}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-mono text-sm">
                          ${formatPrice(position.entryPrice)}
                        </TableCell>
                        <TableCell className="font-mono text-sm">
                          ${formatPrice(position.currentPrice || position.entryPrice)}
                        </TableCell>
                        <TableCell className="font-mono text-sm">
                          {parseFloat(position.currentSize).toFixed(4)}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">{position.leverage}x</Badge>
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          <div className="text-green-500">
                            TP ${formatPrice(position.takeProfitPrice)}
                            <div className="text-[10px] text-green-600/80">
                              +{tpPercent.toFixed(2)}%
                            </div>
                          </div>
                          <div className="text-red-500 mt-1">
                            SL ${formatPrice(position.stopLossPrice)}
                            <div className="text-[10px] text-red-600/80">
                              -{slPercent.toFixed(2)}%
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div
                            className={`font-semibold ${
                              isProfit ? "text-green-500" : "text-red-500"
                            }`}
                          >
                            {isProfit && "+"}${pnl.toFixed(2)}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div
                            className={`font-semibold flex items-center gap-1 ${
                              isProfit ? "text-green-500" : "text-red-500"
                            }`}
                          >
                            {isProfit ? (
                              <TrendingUp className="h-3 w-3" />
                            ) : (
                              <TrendingDown className="h-3 w-3" />
                            )}
                            {isProfit && "+"}
                            {pnlPercent.toFixed(2)}%
                          </div>
                        </TableCell>
                        <TableCell>
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-8 w-8 p-0"
                              >
                                <X className="h-4 w-4" />
                              </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>
                                  Close Position?
                                </AlertDialogTitle>
                                <AlertDialogDescription>
                                  Close {position.symbol} {position.side} position
                                  at market price. Current P&L: {isProfit && "+"}$
                                  {pnl.toFixed(2)} ({isProfit && "+"}
                                  {pnlPercent.toFixed(2)}%)
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction
                                  onClick={() =>
                                    closePositionMutation.mutate(position.id)
                                  }
                                >
                                  Close Position
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </TableCell>
                      </TableRow>

                      {/* DCA trades as indented rows */}
                      {positionTrades.map((trade, idx) => (
                        <TableRow key={trade.id} className="bg-muted/30">
                          <TableCell className="pl-8 text-sm text-muted-foreground">
                            ↳ {trade.tradeType === "ENTRY" ? "Initial Entry" : `DCA #${idx}`}
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-xs">
                              {trade.tradeType}
                            </Badge>
                          </TableCell>
                          <TableCell className="font-mono text-sm">
                            ${formatPrice(trade.price)}
                          </TableCell>
                          <TableCell className="text-muted-foreground">-</TableCell>
                          <TableCell className="font-mono text-sm">
                            {parseFloat(trade.size).toFixed(4)}
                          </TableCell>
                          <TableCell className="text-muted-foreground">-</TableCell>
                          <TableCell className="text-muted-foreground text-sm">
                            ${parseFloat(trade.costUsd).toFixed(2)}
                          </TableCell>
                          <TableCell className="text-muted-foreground">-</TableCell>
                          <TableCell className="text-muted-foreground">-</TableCell>
                          <TableCell></TableCell>
                        </TableRow>
                      ))}
                      </>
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
