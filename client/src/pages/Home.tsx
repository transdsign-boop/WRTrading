import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { useAccount } from "@/hooks/use-account";
import { useCredentialContext } from "@/lib/credential-context";
import { ArrowUpRight, ArrowDownRight, Circle, X } from "lucide-react";
import { useState, useRef, useEffect, useMemo } from "react";
import { TradingBotFace } from "@/components/TradingBotFace";
import { useLiquidationTimeDistribution } from "@/hooks/use-liquidation-time-distribution";

interface Position {
  id: string;
  symbol: string;
  side: string;
  entryPrice: string;
  currentPrice: string;
  currentSize: string;
  unrealizedPnl: string;
  leverage: number;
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

interface ClosedPosition {
  id: string;
  symbol: string;
  side: string;
  entryPrice: string;
  currentSize: string;
  realizedPnl: string;
  closeReason: string;
  closedAt: string;
}

interface StrategyConfig {
  symbol: string;
  takeProfitPercent: string;
  stopLossPercent: string;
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

export default function Home() {
  const { selectedCredentialId, selectedCredential } = useCredentialContext();
  const { data: account } = useAccount(selectedCredentialId);
  const queryClient = useQueryClient();
  const [closingPositionId, setClosingPositionId] = useState<string | null>(null);

  // Drag-to-scroll state and refs for completed trades feed
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [startY, setStartY] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [currentTime, setCurrentTime] = useState(new Date());

  // Update current time every minute
  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentTime(new Date());
    }, 60000);
    return () => clearInterval(interval);
  }, []);

  // Fetch liquidation time distribution for all assets
  const { data: timeDistribution } = useLiquidationTimeDistribution([]);

  // Calculate current liquidation regime
  const getCurrentRegime = (): { regime: 'high-risk' | 'low-risk' | 'mixed' | null; hour: string } => {
    if (!timeDistribution || !timeDistribution.distribution.length) {
      return { regime: null, hour: '' };
    }

    // Get current LA hour
    const month = currentTime.getMonth();
    const isDST = month >= 2 && month < 10;
    const offset = isDST ? -7 : -8;
    let laHour = currentTime.getUTCHours() + offset;
    if (laHour < 0) laHour += 24;
    if (laHour >= 24) laHour -= 24;

    // Format hour
    const formatHour12 = (hour: number): string => {
      if (hour === 0) return '12 AM';
      if (hour < 12) return `${hour} AM`;
      if (hour === 12) return '12 PM';
      return `${hour - 12} PM`;
    };

    const formattedHour = formatHour12(laHour);

    // Find matching hour data
    const convertUTCtoLA = (utcHour: number): number => {
      let hour = utcHour + offset;
      if (hour < 0) hour += 24;
      if (hour >= 24) hour -= 24;
      return hour;
    };

    const hourData = timeDistribution.distribution.find(h => convertUTCtoLA(h.hour) === laHour);
    if (!hourData) {
      return { regime: null, hour: formattedHour };
    }

    // Calculate liquidation bias
    const largeLiqs = (hourData['70-80'].long + hourData['70-80'].short +
      hourData['80-90'].long + hourData['80-90'].short +
      hourData['90-100'].long + hourData['90-100'].short);
    const smallLiqs = (hourData['0-10'].long + hourData['0-10'].short +
      hourData['10-20'].long + hourData['10-20'].short +
      hourData['20-30'].long + hourData['20-30'].short +
      hourData['30-40'].long + hourData['30-40'].short +
      hourData['40-50'].long + hourData['40-50'].short);
    const totalLiqs = largeLiqs + smallLiqs;

    if (totalLiqs === 0) {
      return { regime: 'mixed', hour: formattedHour };
    }

    const largeBias = largeLiqs / totalLiqs;
    const smallBias = smallLiqs / totalLiqs;

    let regime: 'high-risk' | 'low-risk' | 'mixed' = 'mixed';
    if (largeBias > 0.4 && largeLiqs > 10) {
      regime = 'high-risk';
    } else if (smallBias > 0.65 && smallLiqs > 10) {
      regime = 'low-risk';
    }

    return { regime, hour: formattedHour };
  };

  const { regime: liquidationRegime, hour: currentHour } = getCurrentRegime();

  const { data: positions = [] } = useQuery<Position[]>({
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
    refetchInterval: 15000,
    placeholderData: keepPreviousData, // Keep showing previous credential's data while loading
  });

  const { data: allTrades = [] } = useQuery<Trade[]>({
    queryKey: ["trading-trades-open", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/trades?limit=1000&credentialId=${selectedCredentialId}`
        : "/api/trading/trades?limit=1000";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch trades");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 15000,
    placeholderData: keepPreviousData, // Keep showing previous credential's data while loading
  });

  const { data: closedPositions = [] } = useQuery<ClosedPosition[]>({
    queryKey: ["trading-positions-closed", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/positions?status=CLOSED&limit=20&credentialId=${selectedCredentialId}`
        : "/api/trading/positions?status=CLOSED&limit=20";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch closed positions");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 10000, // Reduced to 10 seconds for faster updates
    staleTime: 0, // Always consider data stale so it refetches when account changes
  });

  // Deduplicate closed positions by id to prevent showing replicas
  const uniqueClosedPositions = useMemo(() => {
    const seen = new Set<string>();
    return closedPositions.filter((position) => {
      if (seen.has(position.id)) {
        return false;
      }
      seen.add(position.id);
      return true;
    });
  }, [closedPositions]);

  const { data: strategyConfigs = [] } = useQuery<StrategyConfig[]>({
    queryKey: ["strategy-configs", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/strategies?credentialId=${selectedCredentialId}`
        : "/api/trading/strategies";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch configs");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 30000,
    placeholderData: keepPreviousData, // Keep showing previous credential's data while loading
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
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.message || "Failed to close position");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["trading-positions"] });
      queryClient.invalidateQueries({ queryKey: ["trading-trades-open"] });
      setClosingPositionId(null);
    },
    onError: (error: Error) => {
      console.error("Failed to close position:", error);
      alert(`Failed to close position: ${error.message}`);
      setClosingPositionId(null);
    },
  });

  const handleClosePosition = (positionId: string, symbol: string, side: string) => {
    if (confirm(`Close ${symbol} ${side} position?`)) {
      setClosingPositionId(positionId);
      closePositionMutation.mutate(positionId);
    }
  };

  // Determine if trading is blocked
  const getTradingStatus = (): { isBlocked: boolean; reason: string | null } => {
    // Check if trading is disabled
    if (!tradingConfig?.enabled) {
      return {
        isBlocked: true,
        reason: "Trading Disabled"
      };
    }

    // Check if account has very low balance
    const availableBalance = accountInfo ? parseFloat(accountInfo.availableBalance) : 0;
    if (availableBalance < 10) {
      return {
        isBlocked: true,
        reason: "Low Balance"
      };
    }

    // Check if max positions reached
    const maxPositions = tradingConfig?.maxConcurrentPositions ?? 5;
    const currentPositions = positions.length;
    if (currentPositions >= maxPositions) {
      return {
        isBlocked: true,
        reason: "Max Positions"
      };
    }

    // All good - trades allowed
    return {
      isBlocked: false,
      reason: null
    };
  };

  const tradingStatus = getTradingStatus();

  // Drag-to-scroll handlers
  const handleMouseDown = (e: React.MouseEvent) => {
    if (!scrollRef.current) return;
    setIsDragging(true);
    setStartY(e.pageY - scrollRef.current.offsetTop);
    setScrollTop(scrollRef.current.scrollTop);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || !scrollRef.current) return;
    e.preventDefault();
    const y = e.pageY - scrollRef.current.offsetTop;
    const walk = (y - startY) * 2; // Scroll speed multiplier
    scrollRef.current.scrollTop = scrollTop - walk;
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  const handleMouseLeave = () => {
    setIsDragging(false);
  };

  const totalPnl = positions.reduce((sum, pos) => sum + parseFloat(pos.unrealizedPnl), 0);
  const isPnlPositive = totalPnl >= 0;

  // Calculate percentage of account
  const accountBalance = parseFloat(account?.totalBalance || "0");
  const totalPnlAccountPercent = accountBalance > 0 ? (totalPnl / accountBalance) * 100 : 0;

  // Calculate long vs short exposure
  const longExposure = positions
    .filter(p => p.side === "LONG")
    .reduce((sum, pos) => sum + (parseFloat(pos.currentSize) * parseFloat(pos.currentPrice)), 0);

  const shortExposure = positions
    .filter(p => p.side === "SHORT")
    .reduce((sum, pos) => sum + (parseFloat(pos.currentSize) * parseFloat(pos.currentPrice)), 0);

  const totalExposure = longExposure + shortExposure;
  const longPercent = totalExposure > 0 ? (longExposure / totalExposure) * 100 : 50;
  const shortPercent = totalExposure > 0 ? (shortExposure / totalExposure) * 100 : 50;
  const hedgeBalance = Math.abs(50 - longPercent); // 0 = perfectly hedged, 50 = fully directional

  // Get DCA count for a position
  const getDcaInfo = (positionId: string, symbol: string) => {
    const positionTrades = allTrades.filter(
      (t) =>
        t.positionId === positionId &&
        (t.tradeType === "ENTRY" || t.tradeType === "DCA")
    );

    // Count DCA orders (exclude initial ENTRY)
    // If no trades found, assume just initial entry (dcaCount = 0)
    const dcaCount = Math.max(0, positionTrades.length - 1);

    // Debug: log trade counts for visibility
    if (positionTrades.length === 0) {
      console.warn(`⚠️  No trades found for position ${positionId} (${symbol})`);
    } else {
      console.log(`📊 ${symbol}: ${positionTrades.length} total trades (${dcaCount} DCAs) - trades:`,
        positionTrades.map(t => ({ type: t.tradeType, id: t.id }))
      );
    }

    return { dcaCount };
  };

  // Group positions by symbol and identify hedged pairs
  const groupedPositions = positions.reduce((acc, position) => {
    const symbol = position.symbol;
    if (!acc[symbol]) {
      acc[symbol] = { long: null, short: null };
    }
    if (position.side === "LONG") {
      acc[symbol].long = position;
    } else {
      acc[symbol].short = position;
    }
    return acc;
  }, {} as Record<string, { long: Position | null; short: Position | null }>);

  // Create array of position groups to render
  const positionGroups = Object.entries(groupedPositions).map(([symbol, { long, short }]) => ({
    symbol,
    long,
    short,
    isHedged: long !== null && short !== null,
  }));

  return (
    <div className="space-y-8 md:space-y-12">
      {/* Large PnL Display with Completed Trades Feed */}
      <div className="grid grid-cols-1 md:grid-cols-[1fr_280px] gap-4 md:gap-6">
        {/* Left: Bot Face + PnL Display */}
        <div className="text-center space-y-3 md:space-y-4">
          <div className="flex items-center justify-center gap-4 md:gap-8">
            {/* Account Name */}
            {selectedCredential && (
              <div className="text-sm md:text-base font-light text-zinc-400 tracking-wide max-w-[80px] md:max-w-[120px] text-right truncate">
                {selectedCredential.name}
              </div>
            )}

            {/* Bot Face */}
            <TradingBotFace
              closedPositionsCount={closedPositions.length}
              lastClosedPosition={closedPositions[0] || null}
              isBlocked={tradingStatus.isBlocked}
              blockReason={tradingStatus.reason}
              liquidationRegime={liquidationRegime}
              currentHour={currentHour}
            />

            {/* PnL */}
            <div className={`text-4xl md:text-6xl font-extralight tracking-tight ${isPnlPositive ? "text-lime-400" : "text-red-500"}`}>
              {isPnlPositive ? "+" : ""}${totalPnl.toFixed(2)}
            </div>
          </div>
          <div className="space-y-1">
            <div className={`text-base md:text-lg ${isPnlPositive ? "text-lime-400/60" : "text-red-500/60"}`}>
              {totalPnlAccountPercent >= 0 ? "+" : ""}{totalPnlAccountPercent.toFixed(2)}% of account
            </div>
            <div className="text-xs text-zinc-500 dark:text-zinc-500 light:text-zinc-950 tracking-wide uppercase">
              {positions.length} Active {positions.length === 1 ? "Position" : "Positions"}
            </div>
            {account?.totalBalance && (
              <div className="text-sm text-zinc-600 dark:text-zinc-600 light:text-zinc-950">
                ${parseFloat(account.totalBalance).toFixed(2)} Balance
              </div>
            )}
          </div>
        </div>

        {/* Right: Completed Trades Feed */}
        <div>
          <div className="text-xs text-zinc-600 dark:text-gray-300 light:text-zinc-950 mb-2 tracking-wide uppercase">
            Recent Trades
          </div>
          <div
            ref={scrollRef}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseLeave}
            className={`h-[60px] md:h-[280px] overflow-y-auto space-y-1 ${isDragging ? "cursor-grabbing" : "cursor-grab"} select-none`}
          >
            {uniqueClosedPositions.length === 0 ? (
              <div className="text-center py-8 text-zinc-700 dark:text-gray-300 light:text-zinc-600 text-xs">
                No completed trades
              </div>
            ) : (
              uniqueClosedPositions.map((position) => {
                // Parse position details
                const pnl = parseFloat(position.realizedPnl);
                const isProfit = pnl >= 0;
                const closeReason = position.closeReason?.replace("_", " ") || "CLOSED";
                const closedDate = position.closedAt
                  ? new Date(position.closedAt).toLocaleString("en-US", {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : "";

                return (
                  <div
                    key={position.id}
                    className="grid grid-cols-[auto_auto_auto_1fr_auto] gap-1.5 text-[10px] font-light items-center"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    <span className="text-zinc-400 dark:text-gray-200 light:text-zinc-700 text-right">
                      {position.symbol.replace("USDT", "")}
                    </span>
                    {position.side === "LONG" ? (
                      <span className="text-lime-400">▲</span>
                    ) : (
                      <span className="text-red-500">▼</span>
                    )}
                    <span className={`text-right ${isProfit ? "text-lime-400" : "text-red-500"}`}>
                      {isProfit ? "+" : ""}${pnl.toFixed(2)}
                    </span>
                    <span className="text-zinc-600 dark:text-gray-300 light:text-zinc-500 uppercase text-[9px] text-center">
                      {closeReason}
                    </span>
                    <span className="text-zinc-700 dark:text-gray-200 light:text-zinc-500 text-right">
                      {closedDate}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Hedge Meter */}
      {positions.length > 0 && (
        <div className="max-w-2xl mx-auto space-y-3">
          {/* Visual Meter */}
          <div className="relative h-2 bg-zinc-950 dark:bg-zinc-950 light:bg-zinc-100 rounded-full overflow-hidden flex">
            {/* Long side */}
            <div
              className="hedge-bar-long bg-lime-400 transition-all duration-1000 relative overflow-hidden"
              style={{ width: `${longPercent}%` }}
            >
              <div className="absolute inset-0 bg-lime-400/40 animate-pulse" />
            </div>

            {/* Short side */}
            <div
              className="hedge-bar-short bg-red-500 transition-all duration-1000 relative overflow-hidden"
              style={{ width: `${shortPercent}%` }}
            >
              <div className="absolute inset-0 bg-red-500/40 animate-pulse" />
            </div>

            {/* Balance marker - positioned at the boundary between long and short */}
            <div
              className="absolute top-0 h-full w-0.5 bg-white dark:bg-white light:bg-black transition-all duration-1000 pointer-events-none"
              style={{ left: `${longPercent}%` }}
            />
          </div>

          {/* Minimal Details */}
          <div className="flex items-center justify-between text-[10px] text-zinc-700 dark:text-zinc-700 light:text-zinc-600">
            <div className="flex items-center gap-1.5">
              <ArrowUpRight className="w-3 h-3 text-lime-400/60" />
              <span>{longPercent.toFixed(0)}%</span>
            </div>
            <div className={`w-1.5 h-1.5 rounded-full hedge-indicator ${hedgeBalance < 10 ? "bg-lime-400" : hedgeBalance < 25 ? "bg-yellow-500" : "bg-red-500"}`} />
            <div className="flex items-center gap-1.5">
              <span>{shortPercent.toFixed(0)}%</span>
              <ArrowDownRight className="w-3 h-3 text-red-500/60" />
            </div>
          </div>
        </div>
      )}

      {/* Positions List */}
      {positions.length === 0 ? (
        <div className="text-center py-20 text-zinc-600 dark:text-zinc-600 light:text-zinc-950 text-sm">
          No active positions
        </div>
      ) : (
        <div className="space-y-8">
          {positionGroups.map((group) => {
            if (group.isHedged && group.long && group.short) {
              // Hedged position - combined card
              const longPosition = group.long;
              const shortPosition = group.short;
              const longPnl = parseFloat(longPosition.unrealizedPnl);
              const shortPnl = parseFloat(shortPosition.unrealizedPnl);
              const totalPnl = longPnl + shortPnl;
              const isProfit = totalPnl >= 0;

              // Get DCA info for both sides
              const longDca = getDcaInfo(longPosition.id, longPosition.symbol);
              const shortDca = getDcaInfo(shortPosition.id, shortPosition.symbol);

              return (
                <div
                  key={`${group.symbol}-hedged`}
                  className="space-y-4 pb-6 border-b border-zinc-800/40 dark:border-zinc-800/40 light:border-zinc-400 last:border-0"
                >
                  {/* Header - Symbol and Combined PnL */}
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 md:gap-0">
                    <div className="flex items-center gap-2 md:gap-4">
                      <div className="text-2xl md:text-3xl font-light tracking-tight">
                        {group.symbol.replace("USDT", "")}
                      </div>
                      <div className="text-xs text-lime-400 hedged-badge">
                        HEDGED
                      </div>
                    </div>
                    <div className="text-left md:text-right">
                      <div className={`text-2xl md:text-4xl font-extralight ${isProfit ? "text-lime-400" : "text-red-500"}`}>
                        {isProfit ? "+" : ""}${totalPnl.toFixed(2)}
                      </div>
                    </div>
                  </div>

                  {/* Long and Short Side by Side */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Long Side */}
                    <div className="space-y-3 p-3 md:p-4 rounded-lg border border-lime-500/20">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <ArrowUpRight className="w-4 h-4 text-lime-400" />
                          <span className="text-sm text-lime-400">LONG</span>
                          <span className="text-xs text-zinc-600 dark:text-zinc-600 light:text-zinc-950">{longPosition.leverage}x</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className={`text-lg font-light ${longPnl >= 0 ? "text-lime-400" : "text-red-500"}`}>
                            {longPnl >= 0 ? "+" : ""}${longPnl.toFixed(2)}
                          </div>
                          <button
                            onClick={() => handleClosePosition(longPosition.id, longPosition.symbol, "LONG")}
                            disabled={closingPositionId === longPosition.id}
                            className="p-1 rounded hover:bg-red-500/10 text-zinc-600 dark:text-zinc-600 light:text-zinc-950 hover:text-red-500 transition-colors disabled:opacity-50"
                            title="Close long"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      <div className="text-xs text-zinc-400 dark:text-zinc-400 light:text-zinc-950">
                        {parseFloat(longPosition.currentSize).toFixed(4)} {longPosition.symbol.replace("USDT", "")}
                        <span className="text-zinc-600 dark:text-zinc-600 light:text-zinc-950 ml-1.5">
                          (${(parseFloat(longPosition.currentSize) * parseFloat(longPosition.currentPrice)).toFixed(2)})
                        </span>
                      </div>
                      {/* DCA Indicators for Long */}
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] text-zinc-600 dark:text-zinc-600 light:text-zinc-950">
                          DCA {longDca.dcaCount}
                        </span>
                        {/* Initial entry dot */}
                        <Circle className="w-2 h-2 fill-lime-400 text-lime-400" />
                        {/* DCA dots - only show actual DCAs */}
                        {Array.from({ length: longDca.dcaCount }).map((_, i) => (
                          <Circle
                            key={i}
                            className="w-2 h-2 fill-lime-400 text-lime-400"
                          />
                        ))}
                      </div>
                    </div>

                    {/* Short Side */}
                    <div className="space-y-3 p-3 md:p-4 rounded-lg border border-red-500/20">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <ArrowDownRight className="w-4 h-4 text-red-500" />
                          <span className="text-sm text-red-500">SHORT</span>
                          <span className="text-xs text-zinc-600 dark:text-zinc-600 light:text-zinc-950">{shortPosition.leverage}x</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className={`text-lg font-light ${shortPnl >= 0 ? "text-lime-400" : "text-red-500"}`}>
                            {shortPnl >= 0 ? "+" : ""}${shortPnl.toFixed(2)}
                          </div>
                          <button
                            onClick={() => handleClosePosition(shortPosition.id, shortPosition.symbol, "SHORT")}
                            disabled={closingPositionId === shortPosition.id}
                            className="p-1 rounded hover:bg-red-500/10 text-zinc-600 dark:text-zinc-600 light:text-zinc-950 hover:text-red-500 transition-colors disabled:opacity-50"
                            title="Close short"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      <div className="text-xs text-zinc-400 dark:text-zinc-400 light:text-zinc-950">
                        {parseFloat(shortPosition.currentSize).toFixed(4)} {shortPosition.symbol.replace("USDT", "")}
                        <span className="text-zinc-600 dark:text-zinc-600 light:text-zinc-950 ml-1.5">
                          (${(parseFloat(shortPosition.currentSize) * parseFloat(shortPosition.currentPrice)).toFixed(2)})
                        </span>
                      </div>
                      {/* DCA Indicators for Short */}
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] text-zinc-600 dark:text-zinc-600 light:text-zinc-950">
                          DCA {shortDca.dcaCount}
                        </span>
                        {/* Initial entry dot */}
                        <Circle className="w-2 h-2 fill-red-500 text-red-500" />
                        {/* DCA dots - only show actual DCAs */}
                        {Array.from({ length: shortDca.dcaCount }).map((_, i) => (
                          <Circle
                            key={i}
                            className="w-2 h-2 fill-red-500 text-red-500"
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              );
            } else {
              // Non-hedged position - regular card
              const position = group.long || group.short!;
              const pnl = parseFloat(position.unrealizedPnl);
              const entryPrice = parseFloat(position.entryPrice);
              const currentPrice = parseFloat(position.currentPrice);
              const pnlPercent = (pnl / (parseFloat(position.currentSize) * entryPrice)) * 100 * position.leverage;
              const isProfit = pnl >= 0;
              const priceChange = ((currentPrice - entryPrice) / entryPrice) * 100;
              const { dcaCount } = getDcaInfo(position.id, position.symbol);

              // Get strategy config for progress calculation
              const config = strategyConfigs.find(c => c.symbol === position.symbol);
              const tpPercent = parseFloat(config?.takeProfitPercent || "2");
              const slPercent = parseFloat(config?.stopLossPercent || "1");

              // Calculate SL and TP prices
              let slPrice, tpPrice, progress;
              if (position.side === "LONG") {
                slPrice = entryPrice * (1 - slPercent / 100);
                tpPrice = entryPrice * (1 + tpPercent / 100);
                progress = ((currentPrice - slPrice) / (tpPrice - slPrice)) * 100;
              } else {
                slPrice = entryPrice * (1 + slPercent / 100);
                tpPrice = entryPrice * (1 - tpPercent / 100);
                progress = ((slPrice - currentPrice) / (slPrice - tpPrice)) * 100;
              }
              progress = Math.max(0, Math.min(100, progress)); // Clamp between 0-100

              // Calculate actual TP/SL percentage from ENTRY price (to verify strategy settings)
              const tpPercentFromEntry = ((tpPrice - entryPrice) / entryPrice) * 100;
              const slPercentFromEntry = Math.abs((slPrice - entryPrice) / entryPrice) * 100;

              return (
                <div
                  key={position.id}
                  className="space-y-4 pb-6 border-b border-zinc-800/40 dark:border-zinc-800/40 light:border-zinc-400 last:border-0"
                >
                  {/* Top Row - Symbol, Side, PnL */}
                  <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 md:gap-0">
                    <div className="flex items-center gap-2 md:gap-4 flex-wrap">
                      <div className="text-2xl md:text-3xl font-light tracking-tight">
                        {position.symbol.replace("USDT", "")}
                      </div>
                      <div className={`text-xs px-2.5 py-0.5 rounded-full ${
                        position.side === "LONG"
                          ? "bg-lime-500/10 text-lime-400"
                          : "bg-red-500/10 text-red-500"
                      }`}>
                        {position.side}
                      </div>
                      <div className="text-xs text-zinc-600 dark:text-zinc-600 light:text-zinc-950">
                        {position.leverage}x leverage
                      </div>
                      <button
                        onClick={() => handleClosePosition(position.id, position.symbol, position.side)}
                        disabled={closingPositionId === position.id}
                        className="ml-auto md:ml-2 p-1.5 rounded-md hover:bg-red-500/10 text-zinc-600 dark:text-zinc-600 light:text-zinc-950 hover:text-red-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        title="Close position"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="text-left md:text-right">
                      <div className={`text-2xl md:text-4xl font-extralight ${isProfit ? "text-lime-400" : "text-red-500"}`}>
                        {isProfit ? "+" : ""}${pnl.toFixed(2)}
                      </div>
                      <div className={`text-sm mt-0.5 ${isProfit ? "text-lime-400/60" : "text-red-500/60"}`}>
                        {isProfit ? "+" : ""}{pnlPercent.toFixed(2)}%
                      </div>
                    </div>
                  </div>

                  {/* Progress Bar - SL to TP */}
                  <div className="space-y-1.5">
                    <div className="h-1.5 bg-zinc-900/50 dark:bg-zinc-900/50 light:bg-zinc-300 rounded-full overflow-hidden relative">
                      {/* Progress fill */}
                      <div
                        className={`h-full transition-all duration-1000 position-progress-fill ${
                          progress > 50 ? "bg-lime-400/40" : "bg-red-500/40"
                        }`}
                        style={{ width: `${progress}%` }}
                      />
                      {/* Current position marker */}
                      <div
                        className={`absolute top-0 h-full w-0.5 transition-all duration-1000 position-progress-marker ${
                          progress > 50 ? "bg-lime-400" : "bg-red-500"
                        }`}
                        style={{ left: `${progress}%` }}
                      />
                      {/* Entry marker (middle) */}
                      <div
                        className="absolute top-0 h-full w-0.5 bg-zinc-600"
                        style={{
                          left: `${position.side === "LONG"
                            ? (slPercent / (slPercent + tpPercent)) * 100
                            : (tpPercent / (slPercent + tpPercent)) * 100}%`
                        }}
                      />
                    </div>
                    <div className="flex justify-between text-[10px] text-zinc-700">
                      <div className="text-left">
                        <div className="text-red-500/60">SL</div>
                        <div className="text-[9px] text-red-500/50">
                          -{slPercentFromEntry.toFixed(2)}%
                        </div>
                      </div>
                      <span className={progress > 50 ? "text-lime-400/60" : "text-red-500/60"}>
                        {priceChange >= 0 ? "+" : ""}{priceChange.toFixed(2)}%
                      </span>
                      <div className="text-right">
                        <div className="text-lime-400/60">TP</div>
                        <div className="text-[9px] text-lime-400/50">
                          +{tpPercentFromEntry.toFixed(2)}%
                        </div>
                      </div>
                    </div>
                  </div>

                {/* Position Size and DCA Indicators */}
                <div className="space-y-2">
                  <div className="text-sm text-zinc-400 dark:text-zinc-400 light:text-zinc-950">
                    {parseFloat(position.currentSize).toFixed(4)} {position.symbol.replace("USDT", "")}
                    <span className="text-zinc-600 dark:text-zinc-600 light:text-zinc-950 ml-2">
                      (${(parseFloat(position.currentSize) * currentPrice).toFixed(2)})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-zinc-600 dark:text-zinc-600 light:text-zinc-950">DCA {dcaCount}</span>

                    {/* Initial entry dot */}
                    <Circle
                      className={`w-2 h-2 ${
                        position.side === "LONG"
                          ? "fill-lime-400 text-lime-400"
                          : "fill-red-500 text-red-500"
                      }`}
                    />

                    {/* DCA dots - only show actual DCAs */}
                    {Array.from({ length: dcaCount }).map((_, i) => (
                      <Circle
                        key={i}
                        className={`w-2 h-2 ${
                          position.side === "LONG"
                            ? "fill-lime-400 text-lime-400"
                            : "fill-red-500 text-red-500"
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>
              );
            }
          })}
        </div>
      )}
    </div>
  );
}
