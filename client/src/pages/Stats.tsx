import { useAccount, useCredentials } from "@/hooks/use-account";
import { usePerformance } from "@/hooks/use-performance";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { TrendingUp, TrendingDown, Edit2, Check, X, RotateCcw } from "lucide-react";
import { useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { useCredentialContext } from "@/lib/credential-context";
import { LineChart, Line, XAxis, YAxis, ResponsiveContainer, Tooltip } from "recharts";
import { useTheme } from "next-themes";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface PositionStats {
  totalOpenPositions: number;
  marginInUse: number;
  totalNotionalExposure: number;
  totalUnrealizedPnl: number;
  winningPositions: number;
  losingPositions: number;
}

interface TradingConfig {
  id: string;
  enabled: boolean;
  hedgeModeEnabled: boolean;
  maxConcurrentPositions: number;
  maxCapitalPerAssetPercent: string;
}

export default function Stats() {
  const { selectedCredentialId, selectedCredential } = useCredentialContext();
  const { data: account } = useAccount(selectedCredentialId);
  const { data: performance } = usePerformance(selectedCredentialId);
  const { data: credentials } = useCredentials();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { resolvedTheme } = useTheme();
  const [isEditingInitialBalance, setIsEditingInitialBalance] = useState(false);
  const [editedInitialBalance, setEditedInitialBalance] = useState("");
  const [dateRange, setDateRange] = useState<string>("all");
  const [lowWaterMarkResetKey, setLowWaterMarkResetKey] = useState(0);

  // Chart colors based on theme
  const lineColor = resolvedTheme === "light" ? "#000000" : "#ffffff";
  const tooltipBg = resolvedTheme === "light" ? "#ffffff" : "#18181b";
  const tooltipBorder = resolvedTheme === "light" ? "#e4e4e7" : "#27272a";
  const tooltipColor = resolvedTheme === "light" ? "#18181b" : "#fafafa";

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
    refetchInterval: 15000,
    placeholderData: keepPreviousData,
  });

  const { data: tradingConfig } = useQuery<TradingConfig>({
    queryKey: ["trading-config", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/config?credentialId=${selectedCredentialId}`
        : "/api/trading/config";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch config");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 30000,
    placeholderData: keepPreviousData,
  });

  const { data: pnlHistory = [] } = useQuery<Array<{ timestamp: string; pnl: number }>>({
    queryKey: ["pnl-history", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/pnl-history?credentialId=${selectedCredentialId}`
        : "/api/trading/pnl-history";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch PNL history");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 30000,
    placeholderData: keepPreviousData,
  });

  // Filter PnL history by date range
  const filteredPnlHistory = pnlHistory.filter((item) => {
    const itemDate = new Date(item.timestamp);
    const now = new Date();

    switch (dateRange) {
      case "1h":
        return itemDate >= new Date(now.getTime() - 1 * 60 * 60 * 1000);
      case "4h":
        return itemDate >= new Date(now.getTime() - 4 * 60 * 60 * 1000);
      case "8h":
        return itemDate >= new Date(now.getTime() - 8 * 60 * 60 * 1000);
      case "12h":
        return itemDate >= new Date(now.getTime() - 12 * 60 * 60 * 1000);
      case "1d":
        return itemDate >= new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000);
      case "2d":
        return itemDate >= new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
      case "3d":
        return itemDate >= new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
      case "7d":
        return itemDate >= new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      case "30d":
        return itemDate >= new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      case "90d":
        return itemDate >= new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
      case "all":
      default:
        return true;
    }
  });

  const winRate = performance?.winRate ?? 0;
  const totalTrades = performance?.totalTrades ?? 0;
  const totalWins = performance?.totalWins ?? 0;
  const totalLosses = performance?.totalLosses ?? 0;
  const profitFactor = performance?.profitFactor ?? 0;
  const totalPnl = account ? parseFloat(account.totalPnl) : 0;
  const profitPercentage = account?.profitPercentage ?? 0;
  const initialBalance = account?.initialBalance ? parseFloat(account.initialBalance) : 0;
  const gains = account ? parseFloat(account.totalBalance) - initialBalance : 0;

  // Track the lowest unrealized PnL percentage from open positions (low water mark)
  // This is the unrealized PnL as % of account balance, same as shown on Active Trades page
  const currentUnrealizedPnlPercent = (() => {
    if (!account || !stats) return 0;
    const accountBalance = parseFloat(account.totalBalance);
    const unrealizedPnl = stats.totalUnrealizedPnl;
    return accountBalance > 0 ? (unrealizedPnl / accountBalance) * 100 : 0;
  })();

  // Store the lowest (most negative) unrealized PnL % in localStorage
  // The lowWaterMarkResetKey allows us to reset the value
  const lowestUnrealizedPnl = (() => {
    if (!selectedCredentialId) return currentUnrealizedPnlPercent;

    const storageKey = `lowWaterMark_${selectedCredentialId}`;
    const stored = localStorage.getItem(storageKey);
    const storedValue = stored ? parseFloat(stored) : 0;

    // Current is worse (more negative) than stored, update it
    if (currentUnrealizedPnlPercent < storedValue) {
      localStorage.setItem(storageKey, currentUnrealizedPnlPercent.toString());
      return currentUnrealizedPnlPercent;
    }

    return storedValue;
  })();

  const handleResetLowWaterMark = () => {
    if (!selectedCredentialId) return;

    const storageKey = `lowWaterMark_${selectedCredentialId}`;
    localStorage.setItem(storageKey, "0");
    setLowWaterMarkResetKey(prev => prev + 1);

    toast({
      title: "Low Water Mark Reset",
      description: "Tracking will restart from current unrealized P&L",
    });
  };

  const lowestUnrealizedPnlDollar = (() => {
    if (!account) return 0;
    const accountBalance = parseFloat(account.totalBalance);
    return (lowestUnrealizedPnl / 100) * accountBalance;
  })();

  const handleEditInitialBalance = () => {
    setEditedInitialBalance(initialBalance.toString());
    setIsEditingInitialBalance(true);
  };

  const handleSaveInitialBalance = async () => {
    if (!selectedCredential) return;

    const value = parseFloat(editedInitialBalance);
    if (isNaN(value) || value < 0) {
      toast({
        title: "Invalid Value",
        description: "Please enter a valid positive number",
        variant: "destructive",
      });
      return;
    }

    try {
      const res = await fetch(`/api/credentials/${selectedCredential.id}/initial-balance`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ initialBalance: value }),
      });

      if (!res.ok) throw new Error("Failed to update initial balance");

      toast({
        title: "Success",
        description: "Starting capital updated",
      });

      // Refresh account data
      queryClient.invalidateQueries({ queryKey: ["account", selectedCredentialId] });
      setIsEditingInitialBalance(false);
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    }
  };

  const handleCancelEdit = () => {
    setIsEditingInitialBalance(false);
    setEditedInitialBalance("");
  };

  return (
    <div className="space-y-12 md:space-y-24">

      {/* Large Profit Percentage Display */}
      <section className="space-y-6 md:space-y-8">
        <div className="text-center space-y-4 md:space-y-6">
          <div className={`text-4xl md:text-7xl font-extralight tracking-tight ${profitPercentage >= 0 ? "text-lime-400" : "text-red-500"}`}>
            {profitPercentage >= 0 ? "+" : ""}{profitPercentage.toFixed(2)}%
          </div>
          <div className="text-zinc-500 text-sm tracking-wide">
            Total Gain/Loss
          </div>
        </div>

        {/* Risk Meter */}
        <div className="space-y-3">
          {(() => {
            // Calculate risk based on actual margin in use from exchange
            const marginInUse = stats?.marginInUse ?? 0;
            const totalBalance = account ? parseFloat(account.totalBalance) : 0;
            const riskExposure = totalBalance > 0
              ? ((marginInUse / totalBalance) * 100)
              : 0;

            // Determine risk level color based on margin utilization
            const getRiskColor = (exposure: number) => {
              if (exposure < 50) return "bg-lime-400";     // Less than 50% margin used
              if (exposure < 80) return "bg-yellow-400";   // 50-80% margin used
              return "bg-red-500";                         // More than 80% margin used
            };

            const getRiskLabel = (exposure: number) => {
              if (exposure < 50) return "Low Risk";
              if (exposure < 80) return "Medium Risk";
              return "High Risk";
            };

            return (
              <>
                <div className="flex items-center justify-between text-xs text-zinc-500">
                  <span>Risk Meter (margin utilization)</span>
                  <span className={
                    riskExposure < 50 ? "text-lime-400" :
                    riskExposure < 80 ? "text-yellow-400" :
                    "text-red-500"
                  }>
                    {riskExposure.toFixed(1)}% Margin Used • {getRiskLabel(riskExposure)}
                  </span>
                </div>
                <div className="h-1 bg-zinc-900 rounded-full overflow-hidden relative">
                  <div
                    className={`h-full transition-all duration-1000 stats-progress-fill ${getRiskColor(riskExposure)}`}
                    style={{ width: `${Math.min(riskExposure, 100)}%` }}
                  />
                  {/* Progress marker */}
                  <div
                    className={`absolute top-0 h-full w-0.5 transition-all duration-1000 stats-progress-marker ${getRiskColor(riskExposure)}`}
                    style={{ left: `${Math.min(riskExposure, 100)}%` }}
                  />
                </div>
              </>
            );
          })()}
        </div>

        {/* Capital Details */}
        {account && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 text-center">
              <div>
                <div className="text-xs text-zinc-500 mb-1">Starting Capital</div>
                {isEditingInitialBalance ? (
                  <div className="flex items-center justify-center gap-2">
                    <input
                      type="number"
                      value={editedInitialBalance}
                      onChange={(e) => setEditedInitialBalance(e.target.value)}
                      className="w-24 px-2 py-1 text-sm bg-zinc-800 border border-zinc-700 rounded text-center"
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleSaveInitialBalance();
                        if (e.key === "Escape") handleCancelEdit();
                      }}
                    />
                    <button
                      onClick={handleSaveInitialBalance}
                      className="p-1 hover:bg-lime-500/10 rounded text-lime-400"
                      title="Save"
                    >
                      <Check className="w-3 h-3" />
                    </button>
                    <button
                      onClick={handleCancelEdit}
                      className="p-1 hover:bg-red-500/10 rounded text-red-400"
                      title="Cancel"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-center gap-2">
                    <div className="text-sm font-light text-zinc-300">
                      ${initialBalance.toFixed(2)}
                    </div>
                    <button
                      onClick={handleEditInitialBalance}
                      className="p-1 hover:bg-zinc-800 rounded text-zinc-500 hover:text-zinc-300 transition-colors"
                      title="Edit starting capital"
                    >
                      <Edit2 className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
              <div>
                <div className="text-xs text-zinc-500 mb-1">Current Capital</div>
                <div className="text-sm font-light text-white">
                  ${parseFloat(account.totalBalance).toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-xs text-zinc-500 mb-1">Gains</div>
                <div className={`text-sm font-light ${gains >= 0 ? "text-lime-400" : "text-red-500"}`}>
                  {gains >= 0 ? "+" : ""}${gains.toFixed(2)}
                </div>
              </div>
            </div>
          )}
      </section>

      {/* Account Balance Curve with Date Filter */}
      {pnlHistory.length > 0 && (
        <section className="space-y-6 md:space-y-8">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase">
              Account Balance
            </h2>
            <Select value={dateRange} onValueChange={setDateRange}>
              <SelectTrigger className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1h">Last 1 hour</SelectItem>
                <SelectItem value="4h">Last 4 hours</SelectItem>
                <SelectItem value="8h">Last 8 hours</SelectItem>
                <SelectItem value="12h">Last 12 hours</SelectItem>
                <SelectItem value="1d">Last 24 hours</SelectItem>
                <SelectItem value="2d">Last 2 days</SelectItem>
                <SelectItem value="3d">Last 3 days</SelectItem>
                <SelectItem value="7d">Last 7 days</SelectItem>
                <SelectItem value="30d">Last 30 days</SelectItem>
                <SelectItem value="90d">Last 90 days</SelectItem>
                <SelectItem value="all">All time</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="w-full h-48 md:h-64">
            <ResponsiveContainer width="100%" height="100%" key={resolvedTheme}>
              <LineChart data={filteredPnlHistory} margin={{ top: 5, right: 5, bottom: 5, left: 5 }}>
                <XAxis
                  dataKey="timestamp"
                  hide
                />
                <YAxis
                  hide
                  domain={['dataMin - 10', 'dataMax + 10']}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: tooltipBg,
                    border: `1px solid ${tooltipBorder}`,
                    borderRadius: '8px',
                    color: tooltipColor,
                  }}
                  labelFormatter={(label) => new Date(label).toLocaleDateString()}
                  formatter={(value: number) => [`$${value.toFixed(2)}`, 'Balance']}
                />
                <Line
                  type="monotone"
                  dataKey="pnl"
                  stroke={lineColor}
                  strokeWidth={2}
                  dot={false}
                  animationDuration={1000}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {/* Win Rate & Max Drawdown Circles */}
      <section className="space-y-6 md:space-y-8">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-12">
          {/* Win Rate Circle */}
          <div className="flex flex-col items-center space-y-4">
            <div className="relative w-36 h-36 md:w-48 md:h-48">
              <svg className="w-full h-full transform -rotate-90" viewBox="0 0 192 192">
                {/* Background circle */}
                <circle
                  cx="96"
                  cy="96"
                  r="88"
                  fill="none"
                  stroke="rgb(39, 39, 42)"
                  strokeWidth="8"
                />
                {/* Progress arc */}
                <circle
                  cx="96"
                  cy="96"
                  r="88"
                  fill="none"
                  stroke="rgb(163, 230, 53)"
                  strokeWidth="8"
                  strokeDasharray={`${2 * Math.PI * 88}`}
                  strokeDashoffset={`${2 * Math.PI * 88 * (1 - winRate / 100)}`}
                  className="transition-all duration-1000 winrate-gauge"
                />
                {/* White marker at the end */}
                <circle
                  cx={96 + 88 * Math.cos((winRate / 100) * 2 * Math.PI)}
                  cy={96 + 88 * Math.sin((winRate / 100) * 2 * Math.PI)}
                  r="4"
                  fill="white"
                  className="transition-all duration-1000 winrate-gauge-marker"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <div className="text-3xl md:text-5xl font-extralight tracking-tight">{winRate.toFixed(0)}%</div>
                <div className="text-xs text-zinc-500 tracking-wide">Win Rate</div>
              </div>
            </div>
            <div className="text-xs text-zinc-600">
              {totalTrades} total trades
            </div>
          </div>

          {/* Lowest Unrealized PnL Circle */}
          <div className="flex flex-col items-center space-y-4">
            <div className="relative w-36 h-36 md:w-48 md:h-48">
              <svg className="w-full h-full transform -rotate-90" viewBox="0 0 192 192">
                {/* Background circle */}
                <circle
                  cx="96"
                  cy="96"
                  r="88"
                  fill="none"
                  stroke="rgb(39, 39, 42)"
                  strokeWidth="8"
                />
                {/* Progress arc - Red for drawdown */}
                <circle
                  cx="96"
                  cy="96"
                  r="88"
                  fill="none"
                  stroke="rgb(239, 68, 68)"
                  strokeWidth="8"
                  strokeDasharray={`${2 * Math.PI * 88}`}
                  strokeDashoffset={`${2 * Math.PI * 88 * (1 - Math.min(Math.abs(lowestUnrealizedPnl), 100) / 100)}`}
                  className="transition-all duration-1000 winrate-gauge"
                />
                {/* White marker at the end */}
                <circle
                  cx={96 + 88 * Math.cos((Math.min(Math.abs(lowestUnrealizedPnl), 100) / 100) * 2 * Math.PI)}
                  cy={96 + 88 * Math.sin((Math.min(Math.abs(lowestUnrealizedPnl), 100) / 100) * 2 * Math.PI)}
                  r="4"
                  fill="white"
                  className="transition-all duration-1000 winrate-gauge-marker"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <div className="text-2xl md:text-4xl font-extralight tracking-tight text-red-500">
                  {lowestUnrealizedPnl.toFixed(1)}%
                </div>
                <div className="text-xs text-zinc-500 tracking-wide mt-1">Low Water Mark</div>
              </div>
            </div>
            <div className="flex flex-col items-center gap-2">
              <div className="text-xs text-zinc-600">
                {lowestUnrealizedPnlDollar < 0 ? '-' : '+'}${Math.abs(lowestUnrealizedPnlDollar).toFixed(2)} lowest
              </div>
              <button
                onClick={handleResetLowWaterMark}
                className="flex items-center gap-1 text-[10px] text-zinc-600 hover:text-zinc-400 transition-colors dark:text-zinc-600 dark:hover:text-zinc-400 light:text-zinc-500 light:hover:text-zinc-700"
                title="Reset low water mark"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Win/Loss Visual Comparison */}
      <section className="space-y-6 md:space-y-8">
        <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase text-center">
          Performance Breakdown
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8">
          {/* Wins */}
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <TrendingUp className="w-5 h-5 text-lime-400" />
              <div className="text-xs text-zinc-500 tracking-wide">Wins</div>
            </div>
            <div className="text-3xl md:text-4xl font-extralight text-lime-400">{totalWins}</div>
            {performance?.avgWin !== undefined && (
              <div className="text-xs text-zinc-600">
                ${performance.avgWin.toFixed(2)} avg
              </div>
            )}
            {/* Visual bar */}
            <div className="h-2 bg-zinc-900 rounded-full overflow-hidden relative">
              <div
                className="h-full stats-progress-fill bg-lime-400 transition-all duration-1000"
                style={{ width: `${totalTrades > 0 ? (totalWins / totalTrades) * 100 : 0}%` }}
              />
              {/* Progress marker */}
              <div
                className="absolute top-0 h-full w-0.5 stats-progress-marker bg-lime-400 transition-all duration-1000"
                style={{ left: `${totalTrades > 0 ? (totalWins / totalTrades) * 100 : 0}%` }}
              />
            </div>
          </div>

          {/* Losses */}
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <TrendingDown className="w-5 h-5 text-red-500" />
              <div className="text-xs text-zinc-500 tracking-wide">Losses</div>
            </div>
            <div className="text-3xl md:text-4xl font-extralight text-red-500">{totalLosses}</div>
            {performance?.avgLoss !== undefined && (
              <div className="text-xs text-zinc-600">
                ${Math.abs(performance.avgLoss).toFixed(2)} avg
              </div>
            )}
            {/* Visual bar */}
            <div className="h-2 bg-zinc-900 rounded-full overflow-hidden relative">
              <div
                className="h-full stats-progress-fill bg-red-500 transition-all duration-1000"
                style={{ width: `${totalTrades > 0 ? (totalLosses / totalTrades) * 100 : 0}%` }}
              />
              {/* Progress marker */}
              <div
                className="absolute top-0 h-full w-0.5 stats-progress-marker bg-red-500 transition-all duration-1000"
                style={{ left: `${totalTrades > 0 ? (totalLosses / totalTrades) * 100 : 0}%` }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Profit Factor Gauge */}
      <section className="space-y-8">
        <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase text-center">
          Profit Factor
        </h2>

        <div className="flex flex-col items-center space-y-4">
          <div className="text-4xl md:text-6xl font-extralight tracking-tight">
            {profitFactor.toFixed(2)}
          </div>
          <div className="w-full max-w-md">
            <div className="flex justify-between text-xs text-zinc-600 mb-2">
              <span>0.00</span>
              <span className="text-zinc-500">1.00 = Break Even</span>
              <span>3.00+</span>
            </div>
            <div className="h-2 bg-zinc-900 rounded-full overflow-hidden relative">
              {/* Breakeven marker */}
              <div className="absolute left-1/3 top-0 bottom-0 w-px bg-zinc-700" />
              <div
                className={`h-full stats-progress-fill transition-all duration-1000 ${
                  profitFactor >= 1 ? "bg-lime-400" : "bg-red-500"
                }`}
                style={{ width: `${Math.min((profitFactor / 3) * 100, 100)}%` }}
              />
              {/* Progress marker */}
              <div
                className={`absolute top-0 h-full w-0.5 stats-progress-marker transition-all duration-1000 ${
                  profitFactor >= 1 ? "bg-lime-400" : "bg-red-500"
                }`}
                style={{ left: `${Math.min((profitFactor / 3) * 100, 100)}%` }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Capital Deployment */}
      <section className="space-y-8">
        <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase text-center">
          Capital Status
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8">
          <div className="text-center space-y-2">
            <div className="text-xs text-zinc-500 tracking-wide">Margin In Use</div>
            <div className="text-2xl md:text-3xl font-extralight">${stats?.marginInUse.toFixed(0) ?? "0"}</div>
          </div>
          <div className="text-center space-y-2">
            <div className="text-xs text-zinc-500 tracking-wide">Available</div>
            <div className="text-2xl md:text-3xl font-extralight">
              ${account ? parseFloat(account.availableBalance).toFixed(0) : "0"}
            </div>
          </div>
        </div>

        {/* Capital bar */}
        <div className="space-y-2">
          <div className="h-2 bg-zinc-900 rounded-full overflow-hidden">
            <div
              className="h-full bg-zinc-700 transition-all duration-1000"
              style={{
                width: `${
                  account
                    ? (stats?.marginInUse ?? 0) / parseFloat(account.totalBalance) * 100
                    : 0
                }%`,
              }}
            />
          </div>
          <div className="flex justify-between text-xs text-zinc-600">
            <span>{stats?.totalOpenPositions ?? 0} open positions</span>
            <span>
              {account && stats
                ? ((stats.marginInUse / parseFloat(account.totalBalance)) * 100).toFixed(1)
                : "0"}% utilized
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
