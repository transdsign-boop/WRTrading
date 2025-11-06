import { useQuery } from "@tanstack/react-query";
import { useAccount } from "@/hooks/use-account";
import { ArrowUpRight, ArrowDownRight, Circle } from "lucide-react";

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

interface StrategyConfig {
  symbol: string;
  maxDcaOrders: number;
}

export default function Home() {
  const { data: account } = useAccount();

  const { data: positions = [] } = useQuery<Position[]>({
    queryKey: ["trading-positions"],
    queryFn: async () => {
      const res = await fetch("/api/trading/positions?status=OPEN");
      if (!res.ok) throw new Error("Failed to fetch positions");
      return res.json();
    },
    refetchInterval: 5000,
  });

  const { data: allTrades = [] } = useQuery<Trade[]>({
    queryKey: ["trading-trades-open"],
    queryFn: async () => {
      const res = await fetch("/api/trading/trades?limit=1000");
      if (!res.ok) throw new Error("Failed to fetch trades");
      return res.json();
    },
    refetchInterval: 5000,
  });

  const { data: strategyConfigs = [] } = useQuery<StrategyConfig[]>({
    queryKey: ["strategy-configs"],
    queryFn: async () => {
      const res = await fetch("/api/trading/asset-configs");
      if (!res.ok) throw new Error("Failed to fetch configs");
      return res.json();
    },
    refetchInterval: 10000,
  });

  const totalPnl = positions.reduce((sum, pos) => sum + parseFloat(pos.unrealizedPnl), 0);
  const isPnlPositive = totalPnl >= 0;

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
        (t.tradeType === "ENTRY" || t.tradeType === "DCA") &&
        parseFloat(t.size) > 0 &&
        parseFloat(t.price) > 0
    );

    const config = strategyConfigs.find(c => c.symbol === symbol);
    const maxDcas = config?.maxDcaOrders ?? 3;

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

    return { dcaCount, maxDcas };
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
    <div className="space-y-12">
      {/* Large PnL Display */}
      <div className="text-center space-y-4">
        <div className="flex items-center justify-center gap-4">
          <div className={`text-6xl font-extralight tracking-tight ${isPnlPositive ? "text-lime-400" : "text-red-500"}`}>
            {isPnlPositive ? "+" : ""}${totalPnl.toFixed(2)}
          </div>
        </div>
        <div className="space-y-1">
          <div className="text-xs text-zinc-500 tracking-wide uppercase">
            {positions.length} Active {positions.length === 1 ? "Position" : "Positions"}
          </div>
          {account?.totalBalance && (
            <div className="text-sm text-zinc-600">
              ${parseFloat(account.totalBalance).toFixed(2)} Balance
            </div>
          )}
        </div>
      </div>

      {/* Hedge Meter */}
      {positions.length > 0 && (
        <div className="max-w-2xl mx-auto space-y-3">
          {/* Visual Meter */}
          <div className="relative h-2 bg-zinc-950 rounded-full overflow-hidden flex">
            {/* Long side */}
            <div
              className="bg-lime-400 transition-all duration-1000 relative overflow-hidden"
              style={{ width: `${longPercent}%` }}
            >
              <div className="absolute inset-0 bg-lime-400/40 animate-pulse" />
            </div>

            {/* Short side */}
            <div
              className="bg-red-500 transition-all duration-1000 relative overflow-hidden"
              style={{ width: `${shortPercent}%` }}
            >
              <div className="absolute inset-0 bg-red-500/40 animate-pulse" />
            </div>
          </div>

          {/* Minimal Details */}
          <div className="flex items-center justify-between text-[10px] text-zinc-700">
            <div className="flex items-center gap-1.5">
              <ArrowUpRight className="w-3 h-3 text-lime-400/60" />
              <span>{longPercent.toFixed(0)}%</span>
            </div>
            <div className={`w-1.5 h-1.5 rounded-full ${hedgeBalance < 10 ? "bg-lime-400" : hedgeBalance < 25 ? "bg-yellow-500" : "bg-red-500"}`} />
            <div className="flex items-center gap-1.5">
              <span>{shortPercent.toFixed(0)}%</span>
              <ArrowDownRight className="w-3 h-3 text-red-500/60" />
            </div>
          </div>
        </div>
      )}

      {/* Positions List */}
      {positions.length === 0 ? (
        <div className="text-center py-20 text-zinc-600 text-sm">
          No active positions
        </div>
      ) : (
        <div className="space-y-8">
          {positionGroups.map((group) => {
            if (group.isHedged && group.long && group.short) {
              // Hedged position - combined card
              const longPnl = parseFloat(group.long.unrealizedPnl);
              const shortPnl = parseFloat(group.short.unrealizedPnl);
              const totalPnl = longPnl + shortPnl;
              const isProfit = totalPnl >= 0;

              // Get DCA info for both sides
              const longDca = getDcaInfo(group.long.id, group.long.symbol);
              const shortDca = getDcaInfo(group.short.id, group.short.symbol);

              return (
                <div
                  key={`${group.symbol}-hedged`}
                  className="space-y-4 pb-6 border-b border-zinc-800/40 last:border-0"
                >
                  {/* Header - Symbol and Combined PnL */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <div className="text-3xl font-light tracking-tight">
                        {group.symbol.replace("USDT", "")}
                      </div>
                      <div className="text-xs px-2.5 py-0.5 rounded-full bg-yellow-500/10 text-yellow-400 border border-yellow-500/20">
                        HEDGED
                      </div>
                    </div>
                    <div className="text-right">
                      <div className={`text-4xl font-extralight ${isProfit ? "text-lime-400" : "text-red-500"}`}>
                        {isProfit ? "+" : ""}${totalPnl.toFixed(2)}
                      </div>
                    </div>
                  </div>

                  {/* Long and Short Side by Side */}
                  <div className="grid grid-cols-2 gap-4">
                    {/* Long Side */}
                    <div className="space-y-3 p-4 rounded-lg border border-lime-500/20">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <ArrowUpRight className="w-4 h-4 text-lime-400" />
                          <span className="text-sm text-lime-400">LONG</span>
                          <span className="text-xs text-zinc-600">{group.long.leverage}x</span>
                        </div>
                        <div className={`text-lg font-light ${longPnl >= 0 ? "text-lime-400" : "text-red-500"}`}>
                          {longPnl >= 0 ? "+" : ""}${longPnl.toFixed(2)}
                        </div>
                      </div>
                      <div className="text-xs text-zinc-500">
                        Entry: ${parseFloat(group.long.entryPrice).toFixed(2)} ·
                        Current: ${parseFloat(group.long.currentPrice).toFixed(2)}
                      </div>
                      {/* DCA Indicators for Long */}
                      <div className="flex items-center gap-1 pt-2">
                        <Circle className="w-2 h-2 fill-lime-400 text-lime-400" />
                        {Array.from({ length: longDca.maxDcas }).map((_, i) => (
                          <Circle
                            key={i}
                            className={`w-2 h-2 transition-all ${
                              i < longDca.dcaCount
                                ? "fill-lime-400 text-lime-400"
                                : "fill-none text-zinc-800"
                            }`}
                          />
                        ))}
                        <span className="text-[10px] text-zinc-600 ml-1">
                          {longDca.dcaCount}/{longDca.maxDcas}
                        </span>
                      </div>
                    </div>

                    {/* Short Side */}
                    <div className="space-y-3 p-4 rounded-lg border border-red-500/20">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <ArrowDownRight className="w-4 h-4 text-red-500" />
                          <span className="text-sm text-red-500">SHORT</span>
                          <span className="text-xs text-zinc-600">{group.short.leverage}x</span>
                        </div>
                        <div className={`text-lg font-light ${shortPnl >= 0 ? "text-lime-400" : "text-red-500"}`}>
                          {shortPnl >= 0 ? "+" : ""}${shortPnl.toFixed(2)}
                        </div>
                      </div>
                      <div className="text-xs text-zinc-500">
                        Entry: ${parseFloat(group.short.entryPrice).toFixed(2)} ·
                        Current: ${parseFloat(group.short.currentPrice).toFixed(2)}
                      </div>
                      {/* DCA Indicators for Short */}
                      <div className="flex items-center gap-1 pt-2">
                        <Circle className="w-2 h-2 fill-red-500 text-red-500" />
                        {Array.from({ length: shortDca.maxDcas }).map((_, i) => (
                          <Circle
                            key={i}
                            className={`w-2 h-2 transition-all ${
                              i < shortDca.dcaCount
                                ? "fill-red-500 text-red-500"
                                : "fill-none text-zinc-800"
                            }`}
                          />
                        ))}
                        <span className="text-[10px] text-zinc-600 ml-1">
                          {shortDca.dcaCount}/{shortDca.maxDcas}
                        </span>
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
              const { dcaCount, maxDcas } = getDcaInfo(position.id, position.symbol);

              return (
                <div
                  key={position.id}
                  className="space-y-4 pb-6 border-b border-zinc-800/40 last:border-0"
                >
                  {/* Top Row - Symbol, Side, PnL */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <div className="text-3xl font-light tracking-tight">
                        {position.symbol.replace("USDT", "")}
                      </div>
                      <div className={`text-xs px-2.5 py-0.5 rounded-full ${
                        position.side === "LONG"
                          ? "bg-lime-500/10 text-lime-400"
                          : "bg-red-500/10 text-red-500"
                      }`}>
                        {position.side}
                      </div>
                      <div className="text-xs text-zinc-600">
                        {position.leverage}x leverage
                      </div>
                    </div>

                    <div className="text-right">
                      <div className={`text-4xl font-extralight ${isProfit ? "text-lime-400" : "text-red-500"}`}>
                        {isProfit ? "+" : ""}${pnl.toFixed(2)}
                      </div>
                      <div className={`text-sm mt-0.5 ${isProfit ? "text-lime-400/60" : "text-red-500/60"}`}>
                        {isProfit ? "+" : ""}{pnlPercent.toFixed(2)}%
                      </div>
                    </div>
                  </div>

                {/* Progress Bar */}
                <div className="space-y-1.5">
                  <div className="h-2.5 bg-zinc-900/50 rounded-full overflow-hidden relative">
                    <div
                      className={`h-full transition-all duration-1000 ${
                        isProfit ? "bg-lime-400" : "bg-red-500"
                      }`}
                      style={{ width: `${Math.min(Math.abs(pnlPercent), 100)}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-xs text-zinc-600">
                    <span>Price Movement</span>
                    <span className={isProfit ? "text-lime-400" : "text-red-500"}>
                      {priceChange >= 0 ? "+" : ""}{priceChange.toFixed(2)}%
                    </span>
                  </div>
                </div>

                {/* DCA Indicators */}
                <div className="space-y-2">
                  <div className="text-xs text-zinc-500 uppercase tracking-wide">
                    Entry Layers
                  </div>
                  <div className="flex items-center gap-2">
                    {/* Initial Entry */}
                    <div className="flex items-center gap-1">
                      <Circle className="w-2.5 h-2.5 fill-lime-400 text-lime-400" />
                      <span className="text-xs text-zinc-600">Initial</span>
                    </div>

                    {/* DCA Dots */}
                    {Array.from({ length: maxDcas }).map((_, i) => (
                      <div key={i} className="flex items-center gap-1">
                        <Circle
                          className={`w-2.5 h-2.5 transition-all ${
                            i < dcaCount
                              ? "fill-lime-400 text-lime-400"
                              : "fill-none text-zinc-800"
                          }`}
                        />
                        {i === 0 && <span className="text-xs text-zinc-700">DCA</span>}
                      </div>
                    ))}

                    <div className="ml-2 text-xs text-zinc-600">
                      {dcaCount}/{maxDcas} layers used · {maxDcas - dcaCount} remaining
                    </div>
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
