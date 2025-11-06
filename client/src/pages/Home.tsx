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
      const res = await fetch("/api/trading/trades?positionStatus=OPEN");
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
    const dcaCount = positionTrades.length - 1; // Subtract initial entry

    return { dcaCount, maxDcas };
  };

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

      {/* Positions List */}
      {positions.length === 0 ? (
        <div className="text-center py-20 text-zinc-600 text-sm">
          No active positions
        </div>
      ) : (
        <div className="space-y-8">
          {positions.map((position) => {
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
          })}
        </div>
      )}
    </div>
  );
}
