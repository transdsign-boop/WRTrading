import { useQuery } from "@tanstack/react-query";
import { useCredentialContext } from "@/lib/credential-context";
import { CompliancePanel } from "@/components/CompliancePanel";
import { ActivePositions } from "@/components/trading/ActivePositions";
import { LiveLiquidationFeed } from "@/components/LiveLiquidationFeed";
import { TrendingUp, TrendingDown, BarChart3, Calendar } from "lucide-react";

interface TradingStats {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  totalPnl: string;
  winRate: number;
  avgWin: string;
  avgLoss: string;
  openPositions: number;
}

interface Trade {
  id: string;
  symbol: string;
  side: string;
  tradeType: string;
  price: string;
  size: string;
  costUsd: string;
  status: string;
  closeReason: string | null;
  executedAt: string;
}

export default function Home() {
  const { selectedCredentialId } = useCredentialContext();

  const { data: stats } = useQuery<TradingStats>({
    queryKey: ["trading-stats", selectedCredentialId],
    queryFn: async () => {
      const params = selectedCredentialId ? `?credentialId=${selectedCredentialId}` : "";
      const res = await fetch(`/api/trading/stats${params}`);
      if (!res.ok) throw new Error("Failed to fetch stats");
      return res.json();
    },
    refetchInterval: 30000,
    enabled: !!selectedCredentialId,
  });

  const { data: recentTrades = [] } = useQuery<Trade[]>({
    queryKey: ["recent-trades", selectedCredentialId],
    queryFn: async () => {
      const params = selectedCredentialId ? `?credentialId=${selectedCredentialId}&limit=20` : "?limit=20";
      const res = await fetch(`/api/trading/trades${params}`);
      if (!res.ok) throw new Error("Failed to fetch trades");
      return res.json();
    },
    refetchInterval: 15000,
    enabled: !!selectedCredentialId,
  });

  const totalPnl = parseFloat(stats?.totalPnl || "0");
  const winRate = stats?.winRate || 0;

  return (
    <div className="space-y-6">
      {/* Section 1: Compliance Panel */}
      <CompliancePanel />

      {/* Section 2: Quick Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard
          label="Total P&L"
          value={`$${totalPnl.toFixed(2)}`}
          icon={totalPnl >= 0 ? TrendingUp : TrendingDown}
          color={totalPnl >= 0 ? "text-emerald-400" : "text-red-400"}
        />
        <StatCard
          label="Win Rate"
          value={`${winRate.toFixed(1)}%`}
          icon={BarChart3}
          color={winRate >= 50 ? "text-emerald-400" : "text-amber-400"}
        />
        <StatCard
          label="Open Positions"
          value={`${stats?.openPositions || 0}`}
          icon={BarChart3}
          color="text-zinc-200"
        />
        <StatCard
          label="Total Trades"
          value={`${stats?.totalTrades || 0}`}
          icon={Calendar}
          color="text-zinc-200"
        />
      </div>

      {/* Section 3: Active Positions */}
      <ActivePositions />

      {/* Section 4: Live Liquidation Feed */}
      <LiveLiquidationFeed />

      {/* Section 5: Recent Trades */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-800">
          <h3 className="text-sm font-medium text-zinc-300">Recent Trades</h3>
        </div>
        {recentTrades.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-zinc-500">
            No trades yet
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-zinc-500 border-b border-zinc-800/50">
                  <th className="text-left px-4 py-2 font-medium">Time</th>
                  <th className="text-left px-4 py-2 font-medium">Symbol</th>
                  <th className="text-left px-4 py-2 font-medium">Type</th>
                  <th className="text-left px-4 py-2 font-medium">Side</th>
                  <th className="text-right px-4 py-2 font-medium">Price</th>
                  <th className="text-right px-4 py-2 font-medium">Size</th>
                  <th className="text-right px-4 py-2 font-medium">Cost</th>
                  <th className="text-left px-4 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {recentTrades.map((trade) => (
                  <tr key={trade.id} className="border-b border-zinc-800/30 hover:bg-zinc-800/20">
                    <td className="px-4 py-2 text-zinc-400 font-mono">
                      {new Date(trade.executedAt).toLocaleString(undefined, {
                        month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
                      })}
                    </td>
                    <td className="px-4 py-2 text-zinc-200 font-medium">{trade.symbol}</td>
                    <td className="px-4 py-2">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                        trade.tradeType === "ENTRY" ? "bg-blue-500/20 text-blue-400" :
                        trade.tradeType === "DCA" ? "bg-purple-500/20 text-purple-400" :
                        trade.tradeType === "TAKE_PROFIT" ? "bg-emerald-500/20 text-emerald-400" :
                        trade.tradeType === "STOP_LOSS" ? "bg-red-500/20 text-red-400" :
                        "bg-zinc-500/20 text-zinc-400"
                      }`}>
                        {trade.tradeType}
                      </span>
                    </td>
                    <td className={`px-4 py-2 font-mono ${trade.side === "BUY" ? "text-emerald-400" : "text-red-400"}`}>
                      {trade.side}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-zinc-300">
                      ${parseFloat(trade.price).toFixed(2)}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-zinc-300">
                      {parseFloat(trade.size).toFixed(4)}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-zinc-300">
                      ${parseFloat(trade.costUsd).toFixed(2)}
                    </td>
                    <td className="px-4 py-2">
                      <span className={`text-[10px] font-mono ${
                        trade.status === "executed" ? "text-emerald-400" :
                        trade.status === "failed" ? "text-red-400" :
                        "text-amber-400"
                      }`}>
                        {trade.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function StatCard({ label, value, icon: Icon, color }: { label: string; value: string; icon: any; color: string }) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3 space-y-1">
      <div className="flex items-center gap-1 text-[10px] text-zinc-500 uppercase tracking-wider">
        <Icon className="w-3 h-3" />
        {label}
      </div>
      <div className={`text-lg font-mono ${color}`}>{value}</div>
    </div>
  );
}
