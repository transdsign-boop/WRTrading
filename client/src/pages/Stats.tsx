import { useAccount, useCredentials } from "@/hooks/use-account";
import { usePerformance } from "@/hooks/use-performance";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { TrendingUp, TrendingDown, Edit2, Check, X, RotateCcw } from "lucide-react";
import { useState, useEffect } from "react";
import { useToast } from "@/hooks/use-toast";
import { useCredentialContext } from "@/lib/credential-context";
import { LineChart, Line, XAxis, YAxis, ResponsiveContainer, Tooltip, BarChart, Bar, Cell, ReferenceLine } from "recharts";
import { useTheme } from "@/lib/theme-provider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useLiquidationTimeDistribution } from "@/hooks/use-liquidation-time-distribution";
import { useLiquidationDayHourDistribution } from "@/hooks/use-liquidation-day-hour-distribution";
import { useMeanReversionAnalysis } from "@/hooks/use-mean-reversion-analysis";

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
  const { theme } = useTheme();
  const [isEditingInitialBalance, setIsEditingInitialBalance] = useState(false);
  const [editedInitialBalance, setEditedInitialBalance] = useState("");
  const [dateRange, setDateRange] = useState<string>("all");
  const [lowWaterMarkResetKey, setLowWaterMarkResetKey] = useState(0);
  const [selectedAssets, setSelectedAssets] = useState<string[]>([]);
  const [showAllAssets, setShowAllAssets] = useState(false);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [meanReversionSymbol, setMeanReversionSymbol] = useState(() => {
    return localStorage.getItem('meanReversionSymbol') || "BTCUSDT";
  });
  const [meanReversionInterval, setMeanReversionInterval] = useState(() => {
    return localStorage.getItem('meanReversionInterval') || "1h";
  });

  // Persist mean reversion filter settings
  useEffect(() => {
    localStorage.setItem('meanReversionSymbol', meanReversionSymbol);
  }, [meanReversionSymbol]);

  useEffect(() => {
    localStorage.setItem('meanReversionInterval', meanReversionInterval);
  }, [meanReversionInterval]);

  // Fetch enabled trading assets for mean reversion selector
  const { data: enabledAssets } = useQuery<string[]>({
    queryKey: ["enabled-trading-assets"],
    queryFn: async () => {
      const res = await fetch("/api/trading-assets/enabled");
      if (!res.ok) throw new Error("Failed to fetch enabled assets");
      return res.json();
    },
    staleTime: 60000,
  });

  // Chart colors based on theme
  const lineColor = theme === "light" ? "#000000" : "#ffffff";
  const tooltipBg = theme === "light" ? "#ffffff" : "#18181b";
  const tooltipBorder = theme === "light" ? "#e4e4e7" : "#27272a";
  const tooltipColor = theme === "light" ? "#18181b" : "#fafafa";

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

  // Fetch available assets for liquidation filtering
  const { data: assetCounts } = useQuery<Record<string, number>>({
    queryKey: ["liquidation-assets"],
    queryFn: async () => {
      const res = await fetch("/api/liquidations/counts-by-asset");
      if (!res.ok) throw new Error("Failed to fetch asset counts");
      return res.json();
    },
    refetchInterval: 60000, // Refresh every minute
  });

  // Fetch liquidation time distribution
  const { data: timeDistribution, isLoading: isLoadingTimeDistribution } = useLiquidationTimeDistribution(selectedAssets);

  // Fetch day-hour distribution for weekly heatmap
  const { data: dayHourDistribution } = useLiquidationDayHourDistribution(selectedAssets);

  // Fetch mean reversion analysis
  const { data: meanReversionData, isLoading: isLoadingMeanReversion } = useMeanReversionAnalysis(
    meanReversionSymbol,
    meanReversionInterval
  );

  // Fetch performance by hour (win rates for longs vs shorts)
  const { data: performanceByHour } = useQuery<{
    distribution: Array<{
      hour: number;
      long: { wins: number; losses: number; totalPnl: number; total: number; winRate: number };
      short: { wins: number; losses: number; totalPnl: number; total: number; winRate: number };
    }>;
    totalPositions: number;
    totalLongs: number;
    totalShorts: number;
  }>({
    queryKey: ["performance-by-hour", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/performance/by-hour?credentialId=${selectedCredentialId}`
        : "/api/trading/performance/by-hour";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch performance by hour");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 60000,
    placeholderData: keepPreviousData,
  });

  // Update current time every minute
  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentTime(new Date());
    }, 60000); // Update every minute

    return () => clearInterval(interval);
  }, []);

  // Helper function to convert UTC hour to LA time (Pacific Time)
  const convertUTCtoLA = (utcHour: number): number => {
    // Determine if we're in PDT (March-November) or PST (November-March)
    // This is a simplified check - in reality DST transitions are more complex
    const now = new Date();
    const month = now.getMonth(); // 0-11

    // PDT is roughly March (2) through November (10), UTC-7
    // PST is November through March, UTC-8
    const isDST = month >= 2 && month < 10;
    const offset = isDST ? -7 : -8;

    let laHour = utcHour + offset;
    if (laHour < 0) laHour += 24;
    if (laHour >= 24) laHour -= 24;

    return laHour;
  };

  // Helper function to format hour in 12-hour format
  const formatHour12 = (hour: number): string => {
    if (hour === 0) return '12 AM';
    if (hour < 12) return `${hour} AM`;
    if (hour === 12) return '12 PM';
    return `${hour - 12} PM`;
  };

  // Get current LA hour
  const getCurrentLAHour = (): number => {
    const month = currentTime.getMonth();
    const isDST = month >= 2 && month < 10;
    const offset = isDST ? -7 : -8;

    let laHour = currentTime.getUTCHours() + offset;
    if (laHour < 0) laHour += 24;
    if (laHour >= 24) laHour -= 24;

    return laHour;
  };

  const currentLAHour = getCurrentLAHour();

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
              PNL Curve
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
            <ResponsiveContainer width="100%" height="100%" key={theme}>
              <LineChart data={filteredPnlHistory} margin={{ top: 5, right: 5, bottom: 5, left: 5 }}>
                <XAxis
                  dataKey="timestamp"
                  tickFormatter={(value) => new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                  tick={{ fontSize: 10, fill: theme === "light" ? "#71717a" : "#a1a1aa" }}
                  axisLine={false}
                  tickLine={false}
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
                  strokeWidth={theme === "light" ? 3 : 2}
                  dot={false}
                  animationDuration={1000}
                />
                {initialBalance > 0 && (
                  <ReferenceLine
                    y={initialBalance}
                    stroke={theme === "light" ? "#a1a1aa" : "#52525b"}
                    strokeDasharray="3 3"
                  />
                )}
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

      {/* Liquidation Time Distribution */}
      {(timeDistribution && timeDistribution.distribution.length > 0) || assetCounts ? (
        <section className="space-y-6">
          <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase text-center">
            Liquidation Size Distribution by Time of Day (LA Time)
          </h2>

          {/* Asset Selector */}
          {assetCounts && Object.keys(assetCounts).length > 0 && (() => {
            const sortedAssets = Object.entries(assetCounts).sort((a, b) => b[1] - a[1]);
            const topAssets = sortedAssets.slice(0, 10);
            const remainingAssets = sortedAssets.slice(10);

            return (
              <div className="flex flex-col items-center gap-3">
                <div className="text-xs text-zinc-500">Filter by Asset</div>
                <div className="flex flex-wrap justify-center gap-2 px-4">
                  <button
                    onClick={() => setSelectedAssets([])}
                    className={`px-3 py-1.5 text-xs rounded transition-all ${
                      selectedAssets.length === 0
                        ? 'bg-lime-400 text-zinc-900 font-medium'
                        : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700'
                    }`}
                  >
                    All Assets
                  </button>
                  {topAssets.map(([asset, count]) => (
                    <button
                      key={asset}
                      onClick={() => {
                        if (selectedAssets.includes(asset)) {
                          setSelectedAssets(selectedAssets.filter(a => a !== asset));
                        } else {
                          setSelectedAssets([...selectedAssets, asset]);
                        }
                      }}
                      className={`px-3 py-1.5 text-xs rounded transition-all ${
                        selectedAssets.includes(asset)
                          ? 'bg-lime-400 text-zinc-900 font-medium'
                          : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700'
                      }`}
                    >
                      {asset} ({count})
                    </button>
                  ))}
                  {remainingAssets.length > 0 && (
                    <div className="relative">
                      <button
                        onClick={() => setShowAllAssets(!showAllAssets)}
                        className="px-3 py-1.5 text-xs rounded transition-all bg-zinc-800 text-zinc-400 hover:bg-zinc-700"
                      >
                        {showAllAssets ? 'Show Less' : `+${remainingAssets.length} More`}
                      </button>
                      {showAllAssets && (
                        <div className="absolute top-full left-0 mt-2 bg-zinc-900 border border-zinc-800 rounded-lg shadow-xl z-50 max-h-96 overflow-y-auto p-2 min-w-[200px]">
                          <div className="flex flex-wrap gap-2">
                            {remainingAssets.map(([asset, count]) => (
                              <button
                                key={asset}
                                onClick={() => {
                                  if (selectedAssets.includes(asset)) {
                                    setSelectedAssets(selectedAssets.filter(a => a !== asset));
                                  } else {
                                    setSelectedAssets([...selectedAssets, asset]);
                                  }
                                }}
                                className={`px-3 py-1.5 text-xs rounded transition-all ${
                                  selectedAssets.includes(asset)
                                    ? 'bg-lime-400 text-zinc-900 font-medium'
                                    : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700'
                                }`}
                              >
                                {asset} ({count})
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {timeDistribution && timeDistribution.distribution.length > 0 && (
            <>
              <div className="text-xs text-center text-zinc-600 mb-4">
                {timeDistribution.count.toLocaleString()} liquidations analyzed
                {selectedAssets.length > 0 && ` • ${selectedAssets.join(', ')}`}
              </div>

              {/* Risk regime legend */}
              <div className="flex items-center justify-center gap-6 text-xs text-zinc-500 mb-4 p-3 bg-zinc-900/30 rounded-lg flex-wrap">
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 rounded border-2 border-purple-500"></div>
                  <span>Risk Off Hours (Large Liquidations)</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 rounded border-2 border-cyan-500"></div>
                  <span>Risk On Hours (Small Liquidations)</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 rounded" style={{ boxShadow: '0 0 0 2px rgba(163, 230, 53, 0.8)' }}></div>
                  <span className="font-medium text-lime-400">Current Hour: {formatHour12(currentLAHour)} LA</span>
                </div>
              </div>

              {/* All hourly data rows with column highlight */}
              {/* Reorganize data by LA time order */}
              {(() => {
                // Create LA-sorted array: index 0 = LA hour 0, index 1 = LA hour 1, etc.
                const getLAHourData = (laHour: number) => {
                  // Convert LA hour to UTC hour to find the data
                  const utcHour = (laHour + 8) % 24; // PST offset
                  return timeDistribution.distribution.find(d => d.hour === utcHour) || timeDistribution.distribution[0];
                };

                const laSortedData = Array.from({ length: 24 }, (_, laHour) => ({
                  ...getLAHourData(laHour),
                  laHour
                }));

                return (
              <div className="relative">
                {/* Current hour column highlight spanning all rows */}
                {(() => {
                  // Current LA hour is now the direct index
                  const currentHourIndex = currentLAHour;
                  return (
                    <div
                      className="absolute top-0 bottom-0 pointer-events-none z-10"
                      style={{
                        left: `calc(96px + (100% - 96px) * ${currentHourIndex} / 24)`,
                        width: `calc((100% - 96px - 46px) / 24)`,
                        border: '2px solid rgba(161, 161, 170, 0.6)',
                        borderRadius: '4px',
                      }}
                    />
                  );
                })()}

              {/* Win Rate by Hour - Long vs Short */}
              {performanceByHour && performanceByHour.distribution && (
                <div className="mb-6">
                  <div className="flex items-center gap-4">
                    <div className="text-xs text-zinc-500 w-20 text-right font-mono">
                      Win Rate
                    </div>
                    <div className="flex-1">
                      <div className="flex gap-0.5">
                        {Array.from({ length: 24 }, (_, laHour) => {
                          const utcHour = (laHour + 8) % 24;
                          const hourData = performanceByHour.distribution.find(d => d.hour === utcHour) || performanceByHour.distribution[0];
                          const formattedTime = formatHour12(laHour);
                          const isCurrentHour = laHour === currentLAHour;

                          const longWinRate = hourData.long.winRate;
                          const shortWinRate = hourData.short.winRate;
                          const longTotal = hourData.long.total;
                          const shortTotal = hourData.short.total;

                          // Determine which side wins more at this hour
                          let bgColor = 'rgba(39, 39, 42, 0.3)';
                          let borderColor = 'transparent';
                          let winnerText = 'No data';

                          if (longTotal > 0 || shortTotal > 0) {
                            if (longTotal >= 3 && shortTotal >= 3) {
                              // Both have enough data to compare
                              if (longWinRate > shortWinRate + 10) {
                                // Long clearly wins - green
                                const intensity = Math.min((longWinRate - shortWinRate) / 50, 1);
                                bgColor = `rgba(163, 230, 53, ${intensity * 0.4})`;
                                borderColor = `rgba(163, 230, 53, ${intensity})`;
                                winnerText = `Long: ${longWinRate.toFixed(0)}%`;
                              } else if (shortWinRate > longWinRate + 10) {
                                // Short clearly wins - red
                                const intensity = Math.min((shortWinRate - longWinRate) / 50, 1);
                                bgColor = `rgba(239, 68, 68, ${intensity * 0.4})`;
                                borderColor = `rgba(239, 68, 68, ${intensity})`;
                                winnerText = `Short: ${shortWinRate.toFixed(0)}%`;
                              } else {
                                // Similar win rates
                                winnerText = 'Mixed';
                              }
                            } else if (longTotal >= 3) {
                              const intensity = Math.min(longWinRate / 100, 1);
                              bgColor = `rgba(163, 230, 53, ${intensity * 0.3})`;
                              winnerText = `Long only: ${longWinRate.toFixed(0)}%`;
                            } else if (shortTotal >= 3) {
                              const intensity = Math.min(shortWinRate / 100, 1);
                              bgColor = `rgba(239, 68, 68, ${intensity * 0.3})`;
                              winnerText = `Short only: ${shortWinRate.toFixed(0)}%`;
                            } else {
                              winnerText = 'Low data';
                            }
                          }

                          return (
                            <div
                              key={hourData.hour}
                              className="flex-1 h-8 rounded-sm transition-all duration-300 relative group cursor-pointer"
                              style={{
                                backgroundColor: bgColor,
                                border: `2px solid ${borderColor}`
                              }}
                              title={`${formattedTime}: ${winnerText}`}
                            >
                              {/* Tooltip */}
                              <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-zinc-900 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-10">
                                {formattedTime}<br />
                                <span className="text-lime-400">Long: {longWinRate.toFixed(0)}% ({hourData.long.wins}W/{hourData.long.losses}L)</span><br />
                                <span className="text-red-400">Short: {shortWinRate.toFixed(0)}% ({hourData.short.wins}W/{hourData.short.losses}L)</span><br />
                                <strong>{winnerText}</strong>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  {/* Legend for win rate */}
                  <div className="flex items-center justify-center gap-6 text-xs text-zinc-600 mt-2">
                    <div className="flex items-center gap-2">
                      <div className="w-3 h-3 rounded bg-lime-500/40 border border-lime-500"></div>
                      <span>Long wins more</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="w-3 h-3 rounded bg-red-500/40 border border-red-500"></div>
                      <span>Short wins more</span>
                    </div>
                    <span className="text-zinc-500">
                      ({performanceByHour.totalPositions} positions: {performanceByHour.totalLongs}L / {performanceByHour.totalShorts}S)
                    </span>
                  </div>
                </div>
              )}

              {/* Risk Regime Indicator Row */}
              <div className="mb-6">
                <div className="flex items-center gap-4">
                  <div className="text-xs text-zinc-500 w-20 text-right font-mono">
                    Strategy
                  </div>
                  <div className="flex-1">
                    <div className="flex gap-0.5">
                      {laSortedData.map((hourData) => {
                        // Calculate large liquidation activity (top 30% percentiles: 70-100)
                        const largeLiqs = (hourData['70-80'].long + hourData['70-80'].short +
                          hourData['80-90'].long + hourData['80-90'].short +
                          hourData['90-100'].long + hourData['90-100'].short);

                        // Calculate small liquidation activity (bottom 50% percentiles: 0-50)
                        const smallLiqs = (hourData['0-10'].long + hourData['0-10'].short +
                          hourData['10-20'].long + hourData['10-20'].short +
                          hourData['20-30'].long + hourData['20-30'].short +
                          hourData['30-40'].long + hourData['30-40'].short +
                          hourData['40-50'].long + hourData['40-50'].short);

                        const totalLiqs = largeLiqs + smallLiqs;

                        // Calculate bias: positive = large bias, negative = small bias
                        const largeBias = totalLiqs > 0 ? (largeLiqs / totalLiqs) : 0;
                        const smallBias = totalLiqs > 0 ? (smallLiqs / totalLiqs) : 0;

                        // Determine regime (needs significant bias to qualify)
                        let borderColor = 'transparent';
                        let bgColor = 'rgba(39, 39, 42, 0.3)';

                        if (largeBias > 0.4 && largeLiqs > 10) {
                          // High risk regime - purple
                          const intensity = Math.min(largeBias * 1.5, 1);
                          borderColor = `rgba(168, 85, 247, ${intensity})`;
                          bgColor = `rgba(168, 85, 247, ${intensity * 0.3})`;
                        } else if (smallBias > 0.65 && smallLiqs > 10) {
                          // Low risk regime - cyan
                          const intensity = Math.min(smallBias * 1.2, 1);
                          borderColor = `rgba(6, 182, 212, ${intensity})`;
                          bgColor = `rgba(6, 182, 212, ${intensity * 0.3})`;
                        }

                        const laHour = hourData.laHour;
                        const formattedTime = formatHour12(laHour);
                        const isCurrentHour = laHour === currentLAHour;

                        return (
                          <div
                            key={hourData.hour}
                            className="flex-1 h-8 rounded-sm transition-all duration-300 relative group cursor-pointer"
                            style={{
                              backgroundColor: bgColor,
                              border: `2px solid ${borderColor}`
                            }}
                            title={`${formattedTime}${isCurrentHour ? ' (NOW)' : ''}: ${largeBias > 0.4 ? 'Risk Off' : smallBias > 0.65 ? 'Risk On' : 'Mixed'}`}
                          >
                            {/* Tooltip */}
                            <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-zinc-900 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-10">
                              {formattedTime}<br />
                              Large: {largeLiqs} ({(largeBias * 100).toFixed(0)}%)<br />
                              Small: {smallLiqs} ({(smallBias * 100).toFixed(0)}%)<br />
                              <strong>{largeBias > 0.4 ? '🛑 RISK OFF' : smallBias > 0.65 ? '✅ RISK ON' : '➖ Mixed'}</strong>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Long/Short Liquidation Ratio Line */}
              <div className="mb-8 mt-6">
                <div className="flex items-center gap-4">
                  <div className="text-xs text-zinc-500 w-20 text-right font-mono">
                    Liq Ratio
                  </div>
                  <div className="flex-1 relative h-16">
                    {/* Background grid */}
                    <div className="absolute inset-0 flex items-center">
                      <div className="w-full h-px bg-zinc-800" />
                    </div>

                    {/* Ratio line with SVG */}
                    <svg className="absolute inset-0 w-full h-full" preserveAspectRatio="none">
                      <defs>
                        <linearGradient id="ratioGradient" x1="0%" y1="0%" x2="100%" y2="0%">
                          {laSortedData.map((hourData, idx) => {
                            // Calculate total longs and shorts for this hour across all buckets
                            let totalLongs = 0;
                            let totalShorts = 0;

                            (['0-10', '10-20', '20-30', '30-40', '40-50', '50-60', '60-70', '70-80', '80-90', '90-100'] as const).forEach(bucket => {
                              const data = hourData[bucket];
                              totalLongs += data.long;
                              totalShorts += data.short;
                            });

                            const total = totalLongs + totalShorts;
                            const longRatio = total > 0 ? totalLongs / total : 0.5;

                            // Red if more longs, blue if more shorts
                            const color = longRatio > 0.5
                              ? `rgb(239, 68, 68)`
                              : `rgb(59, 130, 246)`;

                            // Center each stop in its column
                            const position = ((idx + 0.5) / laSortedData.length) * 100;

                            return (
                              <stop key={idx} offset={`${position}%`} stopColor={color} />
                            );
                          })}
                        </linearGradient>
                      </defs>

                      <polyline
                        points={laSortedData.map((hourData, idx) => {
                          // Calculate total longs and shorts for this hour across all buckets
                          let totalLongs = 0;
                          let totalShorts = 0;

                          (['0-10', '10-20', '20-30', '30-40', '40-50', '50-60', '60-70', '70-80', '80-90', '90-100'] as const).forEach(bucket => {
                            const data = hourData[bucket];
                            totalLongs += data.long;
                            totalShorts += data.short;
                          });

                          const total = totalLongs + totalShorts;
                          const longRatio = total > 0 ? totalLongs / total : 0.5;

                          // Map ratio to y position: 50% ratio = middle, 100% = top, 0% = bottom
                          const yPercent = (1 - longRatio) * 100;
                          // Center each point in its column
                          const xPercent = ((idx + 0.5) / laSortedData.length) * 100;

                          return `${xPercent},${yPercent}`;
                        }).join(' ')}
                        fill="none"
                        stroke="url(#ratioGradient)"
                        strokeWidth="2"
                        vectorEffect="non-scaling-stroke"
                      />

                      {/* Data points */}
                      {laSortedData.map((hourData, idx) => {
                        let totalLongs = 0;
                        let totalShorts = 0;

                        (['0-10', '10-20', '20-30', '30-40', '40-50', '50-60', '60-70', '70-80', '80-90', '90-100'] as const).forEach(bucket => {
                          const data = hourData[bucket];
                          totalLongs += data.long;
                          totalShorts += data.short;
                        });

                        const total = totalLongs + totalShorts;
                        const longRatio = total > 0 ? totalLongs / total : 0.5;
                        const yPercent = (1 - longRatio) * 100;
                        // Center each point in its column
                        const xPercent = ((idx + 0.5) / laSortedData.length) * 100;

                        const laHour = hourData.laHour;
                        const isCurrentHour = laHour === currentLAHour;

                        const color = longRatio > 0.5 ? 'rgb(239, 68, 68)' : 'rgb(59, 130, 246)';

                        return (
                          <circle
                            key={idx}
                            cx={`${xPercent}%`}
                            cy={`${yPercent}%`}
                            r="2"
                            fill={color}
                            stroke="none"
                            strokeWidth="0"
                            className="transition-all duration-300"
                          >
                            <title>
                              {formatHour12(laHour)}: {(longRatio * 100).toFixed(1)}% Long / {((1 - longRatio) * 100).toFixed(1)}% Short
                              {'\n'}Long: {totalLongs} | Short: {totalShorts}
                            </title>
                          </circle>
                        );
                      })}
                    </svg>

                    {/* Labels */}
                    <div className="absolute left-0 top-0 text-[10px] text-red-400 -translate-y-full">100% Long</div>
                    <div className="absolute left-0 bottom-0 text-[10px] text-blue-400 translate-y-full">100% Short</div>
                    <div className="absolute left-0 top-1/2 text-[10px] text-zinc-600 -translate-y-1/2">50/50</div>
                  </div>
                </div>
              </div>

          {/* Percentile buckets as rows with long/short split */}
          <div className="space-y-4">
            {['90-100', '80-90', '70-80', '60-70', '50-60', '40-50', '30-40', '20-30', '10-20', '0-10'].map((bucket) => {
              // Prepare data for this percentile bucket across all hours - sorted by LA time
              const bucketData = laSortedData.map(hourData => {
                const data = hourData[bucket as keyof typeof hourData] as { long: number; short: number };
                return {
                  hour: hourData.hour,
                  laHour: hourData.laHour,
                  long: data.long,
                  short: data.short,
                  total: data.long + data.short,
                };
              });

              const maxCount = Math.max(...bucketData.map(d => d.total));

              return (
                <div key={bucket} className="space-y-2">
                  <div className="flex items-center gap-4">
                    <div className="text-xs text-zinc-500 w-20 text-right font-mono">
                      {bucket}%
                    </div>
                    <div className="flex-1">
                      <div className="flex gap-0.5">
                        {bucketData.map((data) => {
                          const laHour = data.laHour;
                          const formattedTime = formatHour12(laHour);
                          const isCurrentHour = laHour === currentLAHour;

                          // Calculate the percentage of each side
                          const longPercent = data.total > 0 ? (data.long / data.total) * 100 : 50;
                          const shortPercent = 100 - longPercent;

                          // Calculate intensity for overall brightness
                          const intensity = maxCount > 0 ? data.total / maxCount : 0;

                          // Line color based on which side dominates
                          const lineColor = longPercent > 50 ? 'rgb(239, 68, 68)' : 'rgb(59, 130, 246)';

                          return (
                            <div
                              key={data.hour}
                              className="flex-1 h-6 rounded-sm transition-all duration-300 hover:ring-1 hover:ring-lime-400 cursor-pointer relative group"
                              style={{
                                backgroundColor: intensity > 0
                                  ? `rgba(163, 230, 53, ${0.2 + intensity * 0.8})`
                                  : 'rgba(39, 39, 42, 0.3)'
                              }}
                              title={`${formattedTime}${isCurrentHour ? ' (NOW)' : ''}\nLong: ${data.long} | Short: ${data.short}`}
                            >
                              {/* Vertical divider line showing long/short ratio */}
                              {data.total > 0 && (
                                <div
                                  className="absolute top-0 bottom-0 w-0.5 transition-all duration-300"
                                  style={{
                                    left: `${shortPercent}%`,
                                    backgroundColor: lineColor,
                                    opacity: 0.9
                                  }}
                                />
                              )}

                              {/* Tooltip on hover */}
                              <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-zinc-900 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-10">
                                {formattedTime}<br />
                                <span className="text-red-400">Long: {data.long}</span> | <span className="text-blue-400">Short: {data.short}</span><br />
                                Total: {data.total}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Hour labels */}
          <div className="flex items-center gap-4 mt-2">
            <div className="w-20"></div>
            <div className="flex-1 flex gap-0.5 text-[10px] text-zinc-600">
              {laSortedData.map((hourData, idx) => {
                const laHour = hourData.laHour;
                // Only show label every 3 hours to avoid crowding
                const showLabel = idx % 3 === 0;
                return (
                  <div key={laHour} className="flex-1 text-center">
                    {showLabel ? formatHour12(laHour) : ''}
                  </div>
                );
              })}
            </div>
          </div>
              </div>
                );
              })()}

          {/* Legend */}
          <div className="space-y-3 mt-6">
            <div className="flex items-center justify-center gap-6 text-xs text-zinc-600">
              <div className="flex items-center gap-2">
                <div className="w-6 h-4 rounded relative" style={{ backgroundColor: 'rgba(163, 230, 53, 0.6)' }}>
                  <div className="absolute top-0 bottom-0 w-0.5 bg-red-500" style={{ left: '70%' }}></div>
                </div>
                <span>Red line = More longs liquidated</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-6 h-4 rounded relative" style={{ backgroundColor: 'rgba(163, 230, 53, 0.6)' }}>
                  <div className="absolute top-0 bottom-0 w-0.5 bg-blue-500" style={{ left: '30%' }}></div>
                </div>
                <span>Blue line = More shorts liquidated</span>
              </div>
            </div>
            <div className="flex items-center justify-center gap-4 text-xs text-zinc-600">
              <span>Less frequent</span>
              <div className="flex gap-1">
                {[0.2, 0.4, 0.6, 0.8, 1.0].map((intensity) => (
                  <div
                    key={intensity}
                    className="w-6 h-4 rounded"
                    style={{ backgroundColor: `rgba(163, 230, 53, ${intensity})` }}
                  />
                ))}
              </div>
              <span>More frequent</span>
            </div>
          </div>

          {/* Percentile thresholds reference */}
          <div className="mt-6 p-4 bg-zinc-900/30 rounded-lg">
            <div className="text-xs text-zinc-500 mb-2 text-center">Size Thresholds (USD)</div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs font-mono">
              <div className="text-center">
                <div className="text-zinc-600">10th</div>
                <div className="text-zinc-400">${timeDistribution.percentileThresholds.p10.toFixed(0)}</div>
              </div>
              <div className="text-center">
                <div className="text-zinc-600">30th</div>
                <div className="text-zinc-400">${timeDistribution.percentileThresholds.p30.toFixed(0)}</div>
              </div>
              <div className="text-center">
                <div className="text-zinc-600">50th</div>
                <div className="text-zinc-400">${timeDistribution.percentileThresholds.p50.toFixed(0)}</div>
              </div>
              <div className="text-center">
                <div className="text-zinc-600">70th</div>
                <div className="text-zinc-400">${timeDistribution.percentileThresholds.p70.toFixed(0)}</div>
              </div>
              <div className="text-center">
                <div className="text-zinc-600">90th</div>
                <div className="text-zinc-400">${timeDistribution.percentileThresholds.p90.toFixed(0)}</div>
              </div>
            </div>
          </div>
            </>
          )}
        </section>
      ) : null}

      {/* Day of Week × Hour Heatmap */}
      {dayHourDistribution && dayHourDistribution.distribution.length > 0 && (
        <section className="space-y-6">
          <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase text-center">
            Liquidations by Day of Week × Hour (LA Time)
          </h2>

          <div className="text-xs text-center text-zinc-600 mb-4">
            {dayHourDistribution.count.toLocaleString()} liquidations analyzed
            {selectedAssets.length > 0 && ` • ${selectedAssets.join(', ')}`}
          </div>

          {/* Heatmap grid */}
          {(() => {
            // Reorganize data by LA time (Pacific)
            // Convert UTC day/hour data to LA day/hour grid
            const laData = dayHourDistribution.distribution;
            const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

            // Helper to get UTC day/hour from LA day/hour
            const getUTCFromLA = (laDay: number, laHour: number) => {
              const utcHour = (laHour + 8) % 24; // PST offset
              const utcDay = laHour >= 16 ? (laDay + 1) % 7 : laDay; // Day shifts after 4pm LA
              return { utcDay, utcHour };
            };

            // Build LA-organized grid
            const laGrid = dayNames.map((name, laDay) => {
              const hours = Array.from({ length: 24 }, (_, laHour) => {
                const { utcDay, utcHour } = getUTCFromLA(laDay, laHour);
                const utcData = laData[utcDay]?.hours[utcHour] || { long: 0, short: 0, total: 0, hour: laHour };
                return { ...utcData, laHour };
              });
              return { day: laDay, dayName: name, hours };
            });

            // Calculate total liquidations per day for day-level brightness
            const dayTotals = laGrid.map(dayData =>
              dayData.hours.reduce((sum, h) => sum + h.total, 0)
            );
            const maxDayTotal = Math.max(...dayTotals);
            const minDayTotal = Math.min(...dayTotals);
            const dayRange = maxDayTotal - minDayTotal;

            // Apply power curve to exaggerate differences
            const getDayIntensity = (total: number) => {
              if (dayRange === 0) return 0.5;
              const normalized = (total - minDayTotal) / dayRange;
              return 0.1 + Math.pow(normalized, 1.5) * 0.9;
            };

            // Get current LA day and hour for highlighting
            const now = new Date();
            const laTime = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
            const currentLADay = laTime.getDay();
            const currentLAHour = laTime.getHours();

            return (
              <div className="space-y-1">
                {/* Hour labels header - in LA time */}
                <div className="flex items-center gap-1">
                  <div className="w-16 text-xs text-zinc-600 text-right pr-2">Day (PT)</div>
                  <div className="flex-1 flex gap-0.5">
                    {Array.from({ length: 24 }, (_, laHour) => (
                      <div key={laHour} className="flex-1 text-[9px] text-zinc-600 text-center">
                        {laHour % 3 === 0 ? formatHour12(laHour).replace(' ', '') : ''}
                      </div>
                    ))}
                  </div>
                  <div className="w-12 text-xs text-zinc-600 text-center">Total</div>
                </div>

                {/* Day rows - now in LA time */}
                {laGrid.map((dayData, dayIdx) => {
                  const dayTotal = dayTotals[dayIdx];
                  const dayIntensity = getDayIntensity(dayTotal);

                  return (
                    <div
                      key={dayData.day}
                      className="flex items-center gap-1 rounded px-1 -mx-1"
                      style={{
                        backgroundColor: `rgba(163, 230, 53, ${dayIntensity * 0.12})`
                      }}
                    >
                      <div
                        className="w-16 text-xs text-right pr-2 font-mono"
                        style={{
                          color: `rgba(163, 230, 53, ${dayIntensity})`,
                          fontWeight: dayIntensity > 0.7 ? 600 : 400
                        }}
                      >
                        {dayData.dayName.slice(0, 3)}
                      </div>
                      <div className="flex-1 flex gap-0.5">
                        {dayData.hours.map((hourData) => {
                          // Combine cell intensity with day intensity for overall brightness
                          const cellIntensity = dayHourDistribution.maxTotal > 0
                            ? hourData.total / dayHourDistribution.maxTotal
                            : 0;
                          // Multiply by day intensity so active days are brighter overall
                          const boostedIntensity = cellIntensity * dayIntensity;

                          // Calculate long/short ratio for color
                          const longRatio = hourData.total > 0
                            ? hourData.long / hourData.total
                            : 0.5;

                          // Color based on long/short bias, intensity based on activity
                          let bgColor = `rgba(39, 39, 42, ${0.05 + dayIntensity * 0.15})`;
                          let borderColor = 'transparent';

                          if (hourData.total > 0) {
                            if (longRatio > 0.55) {
                              // More longs liquidated - red tint
                              bgColor = `rgba(239, 68, 68, ${boostedIntensity})`;
                              borderColor = `rgba(239, 68, 68, ${0.15})`;
                            } else if (longRatio < 0.45) {
                              // More shorts liquidated - blue tint
                              bgColor = `rgba(59, 130, 246, ${boostedIntensity})`;
                              borderColor = `rgba(59, 130, 246, ${0.15})`;
                            } else {
                              // Balanced - green
                              bgColor = `rgba(163, 230, 53, ${boostedIntensity})`;
                            }
                          }

                          const laHour = hourData.laHour;

                          // Check if this is the current day/hour (now fully LA-based)
                          const isCurrentTime = dayData.day === currentLADay && laHour === currentLAHour;

                          return (
                            <div
                              key={hourData.hour}
                              className="flex-1 h-6 rounded-sm transition-all duration-300 hover:ring-1 hover:ring-white cursor-pointer relative group"
                              style={{
                                backgroundColor: bgColor,
                                border: isCurrentTime ? '2px solid white' : `1px solid ${borderColor}`,
                                boxShadow: isCurrentTime ? '0 0 8px rgba(255,255,255,0.5)' : 'none'
                              }}
                            >
                              {/* Tooltip */}
                              <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-zinc-900 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-10">
                                {dayData.dayName} {formatHour12(laHour)} LA<br />
                                <span className="text-red-400">Long: {hourData.long}</span> |{' '}
                                <span className="text-blue-400">Short: {hourData.short}</span><br />
                                Total: {hourData.total}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      {/* Day total indicator */}
                      <div
                        className="w-12 text-[10px] text-center font-mono"
                        style={{
                          color: `rgba(163, 230, 53, ${dayIntensity})`
                        }}
                      >
                        {dayTotal.toLocaleString()}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}

          {/* Legend */}
          <div className="flex items-center justify-center gap-6 text-xs text-zinc-600 mt-4">
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 rounded" style={{ backgroundColor: 'rgba(239, 68, 68, 0.6)' }}></div>
              <span>More longs liquidated</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 rounded" style={{ backgroundColor: 'rgba(163, 230, 53, 0.6)' }}></div>
              <span>Balanced</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 rounded" style={{ backgroundColor: 'rgba(59, 130, 246, 0.6)' }}></div>
              <span>More shorts liquidated</span>
            </div>
          </div>
        </section>
      )}

      {/* Mean Reversion vs Trend Predictor */}
      <section className="space-y-6">
        <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase text-center">
          Mean Reversion vs Trend Predictor
        </h2>

        {/* Controls */}
        <div className="flex items-center justify-center gap-4">
          <Select value={meanReversionSymbol} onValueChange={setMeanReversionSymbol}>
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              <SelectItem value="ALL">ALL ASSETS</SelectItem>
              {enabledAssets && enabledAssets.length > 0 ? (
                enabledAssets
                  .sort((a, b) => a.localeCompare(b))
                  .map((asset) => (
                    <SelectItem key={asset} value={asset}>
                      {asset.replace('USDT', '')}
                    </SelectItem>
                  ))
              ) : (
                <>
                  <SelectItem value="BTCUSDT">BTC</SelectItem>
                  <SelectItem value="ETHUSDT">ETH</SelectItem>
                  <SelectItem value="SOLUSDT">SOL</SelectItem>
                </>
              )}
            </SelectContent>
          </Select>

          <Select value={meanReversionInterval} onValueChange={setMeanReversionInterval}>
            <SelectTrigger className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1m">1m</SelectItem>
              <SelectItem value="3m">3m</SelectItem>
              <SelectItem value="5m">5m</SelectItem>
              <SelectItem value="15m">15m</SelectItem>
              <SelectItem value="1h">1h</SelectItem>
              <SelectItem value="4h">4h</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {isLoadingMeanReversion ? (
          <div className="text-center text-zinc-500">Loading analysis...</div>
        ) : meanReversionData && meanReversionData.distribution.length > 0 ? (
          <>
            <div className="text-xs text-center text-zinc-600 mb-4">
              {meanReversionData.count.toLocaleString()} candles analyzed •{' '}
              Overall: {(meanReversionData.overallMeanReversionRate * 100).toFixed(1)}% mean reversion
            </div>

            {/* Heatmap grid */}
            {(() => {
              // Reorganize data by LA time (Pacific)
              const utcData = meanReversionData.distribution;
              const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

              // Helper to get UTC day/hour from LA day/hour
              const getUTCFromLA = (laDay: number, laHour: number) => {
                const utcHour = (laHour + 8) % 24; // PST offset
                const utcDay = laHour >= 16 ? (laDay + 1) % 7 : laDay; // Day shifts after 4pm LA
                return { utcDay, utcHour };
              };

              // Build LA-organized grid
              const laGrid = dayNames.map((name, laDay) => {
                const hours = Array.from({ length: 24 }, (_, laHour) => {
                  const { utcDay, utcHour } = getUTCFromLA(laDay, laHour);
                  const hourData = utcData[utcDay]?.hours[utcHour] || { meanReversion: 0, trend: 0, total: 0, meanReversionRate: 0.5, hour: laHour };
                  return { ...hourData, laHour };
                });
                return { day: laDay, dayName: name, hours };
              });

              // Get current LA day and hour for highlighting
              const now = new Date();
              const laTime = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
              const currentLADay = laTime.getDay();
              const currentLAHour = laTime.getHours();

              return (
            <div className="space-y-1">
              {/* Hour labels header */}
              <div className="flex items-center gap-1">
                <div className="w-16 text-xs text-zinc-600 text-right pr-2">Day (PT)</div>
                <div className="flex-1 flex gap-0.5">
                  {Array.from({ length: 24 }, (_, laHour) => (
                    <div key={laHour} className="flex-1 text-[9px] text-zinc-600 text-center">
                      {laHour % 3 === 0 ? formatHour12(laHour).replace(' ', '') : ''}
                    </div>
                  ))}
                </div>
              </div>

              {/* Day rows - now in LA time */}
              {laGrid.map((dayData) => (
                <div key={dayData.day} className="flex items-center gap-1">
                  <div className="w-16 text-xs text-zinc-500 text-right pr-2 font-mono">
                    {dayData.dayName.slice(0, 3)}
                  </div>
                  <div className="flex-1 flex gap-0.5">
                    {dayData.hours.map((hourData) => {
                      const rate = hourData.meanReversionRate;
                      const hasData = hourData.total > 0;

                      // Color: cyan for mean reversion, orange for trend
                      // Rate > 0.5 = more mean reversion, Rate < 0.5 = more trend
                      let bgColor = 'rgba(39, 39, 42, 0.3)';

                      if (hasData) {
                        if (rate > 0.55) {
                          // Mean reversion dominant - cyan
                          const intensity = Math.min((rate - 0.5) * 4, 1);
                          bgColor = `rgba(6, 182, 212, ${0.2 + intensity * 0.6})`;
                        } else if (rate < 0.45) {
                          // Trend dominant - orange
                          const intensity = Math.min((0.5 - rate) * 4, 1);
                          bgColor = `rgba(251, 146, 60, ${0.2 + intensity * 0.6})`;
                        } else {
                          // Balanced - dim
                          bgColor = 'rgba(163, 230, 53, 0.15)';
                        }
                      }

                      const laHour = hourData.laHour;

                      // Check if this is the current day/hour (now fully LA-based)
                      const isCurrentTime = dayData.day === currentLADay && laHour === currentLAHour;

                      return (
                        <div
                          key={hourData.hour}
                          className="flex-1 h-6 rounded-sm transition-all duration-300 hover:ring-1 hover:ring-white cursor-pointer relative group"
                          style={{
                            backgroundColor: bgColor,
                            border: isCurrentTime ? '2px solid white' : 'none',
                            boxShadow: isCurrentTime ? '0 0 8px rgba(255,255,255,0.5)' : 'none'
                          }}
                        >
                          {/* Tooltip */}
                          <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-zinc-900 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-10">
                            {dayData.dayName} {formatHour12(laHour)} LA<br />
                            <span className="text-cyan-400">Reversion: {hourData.meanReversion}</span> |{' '}
                            <span className="text-orange-400">Trend: {hourData.trend}</span><br />
                            Rate: {(rate * 100).toFixed(0)}% mean reversion
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
              );
            })()}

            {/* Legend */}
            <div className="flex items-center justify-center gap-6 text-xs text-zinc-600 mt-4">
              <div className="flex items-center gap-2">
                <div className="w-4 h-4 rounded" style={{ backgroundColor: 'rgba(6, 182, 212, 0.6)' }}></div>
                <span>Mean Reversion likely</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-4 h-4 rounded" style={{ backgroundColor: 'rgba(163, 230, 53, 0.15)' }}></div>
                <span>Balanced (50/50)</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-4 h-4 rounded" style={{ backgroundColor: 'rgba(251, 146, 60, 0.6)' }}></div>
                <span>Trend likely</span>
              </div>
            </div>

            <div className="text-xs text-center text-zinc-600 mt-2">
              <strong>Cyan</strong> = Price tends to reverse • <strong>Orange</strong> = Price tends to continue
            </div>
          </>
        ) : (
          <div className="text-center text-zinc-500">No data available</div>
        )}
      </section>

      {/* Liquidation Momentum Analysis */}
      <section className="space-y-6">
        <div>
          <h3 className="text-lg font-semibold text-zinc-950 dark:text-zinc-50">
            Post-Liquidation Price Behavior
          </h3>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
            Historical analysis of price movement after liquidations (15-minute window)
          </p>
        </div>

        <MomentumAnalysisTable />
      </section>
    </div>
  );
}

function MomentumAnalysisTable() {
  const [threshold, setThreshold] = useState(() => {
    return parseFloat(localStorage.getItem('momentumThreshold') || '0.2');
  });
  const [selectedAsset, setSelectedAsset] = useState<string>(() => {
    return localStorage.getItem('momentumSelectedAsset') || 'ALL';
  });

  // Fetch all enabled trading assets for dropdown
  const { data: assetsData } = useQuery({
    queryKey: ["trading-assets-enabled"],
    queryFn: async () => {
      const res = await fetch("/api/trading-assets/enabled");
      if (!res.ok) throw new Error("Failed to fetch trading assets");
      return res.json();
    },
    staleTime: 60 * 1000, // Cache for 1 minute
  });

  const { data, isLoading, error } = useQuery({
    queryKey: ["liquidation-momentum-analysis", threshold, selectedAsset],
    queryFn: async () => {
      console.log('Fetching momentum analysis for:', selectedAsset);
      const params = new URLSearchParams({ threshold: threshold.toString() });
      if (selectedAsset !== 'ALL') {
        params.append('symbol', selectedAsset);
      }
      const res = await fetch(`/api/liquidations/momentum-analysis?${params}`);
      if (!res.ok) {
        const errorText = await res.text();
        console.error('API error:', errorText);
        throw new Error("Failed to fetch momentum analysis");
      }
      const result = await res.json();
      console.log('Momentum analysis result:', result);
      return result;
    },
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
    retry: 1,
    gcTime: 10 * 60 * 1000, // Keep in cache for 10 minutes
    enabled: selectedAsset === 'ALL' || !!selectedAsset, // Only run if asset is selected
  });

  // Persist threshold and selected asset to localStorage
  useEffect(() => {
    localStorage.setItem('momentumThreshold', threshold.toString());
  }, [threshold]);

  useEffect(() => {
    localStorage.setItem('momentumSelectedAsset', selectedAsset);
  }, [selectedAsset]);

  return (
    <div className="space-y-4">
      {/* Controls - always visible */}
      <div className="flex items-center gap-4 flex-wrap">
        <div className="flex items-center gap-2">
          <label htmlFor="asset-selector" className="text-sm font-medium text-zinc-950 dark:text-zinc-50">
            Asset:
          </label>
          <Select value={selectedAsset} onValueChange={setSelectedAsset}>
            <SelectTrigger id="asset-selector" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Assets (Top 10)</SelectItem>
              {assetsData?.map((symbol: string) => (
                <SelectItem key={symbol} value={symbol}>
                  {symbol}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="threshold" className="text-sm font-medium text-zinc-950 dark:text-zinc-50">
            Movement Threshold:
          </label>
          <input
            id="threshold"
            type="number"
            min="0.1"
            max="5"
            step="0.1"
            value={threshold}
            onChange={(e) => setThreshold(parseFloat(e.target.value) || 0.2)}
            className="w-20 px-2 py-1 text-sm border border-zinc-300 dark:border-zinc-700 rounded bg-white dark:bg-zinc-900 text-zinc-950 dark:text-zinc-50"
          />
          <span className="text-sm text-zinc-600 dark:text-zinc-400">%</span>
        </div>
        {data && (
          <div className="text-xs text-zinc-600 dark:text-zinc-400">
            <p><strong>Analyzing {data.totalAnalyzed} liquidations</strong> • Looking {data.lookAheadMinutes} minutes ahead</p>
          </div>
        )}
      </div>

      {/* Loading State */}
      {isLoading && (
        <div className="text-center text-zinc-500">
          {selectedAsset === 'ALL'
            ? 'Loading analysis... (Analyzing top 10 assets with 100 samples each, this may take 1-2 minutes)'
            : `Loading analysis for ${selectedAsset}... (Analyzing all liquidations, this may take a moment)`}
        </div>
      )}

      {/* Error State */}
      {error && !isLoading && (
        <div className="text-center text-red-500">Error loading analysis: {(error as Error).message}</div>
      )}

      {/* No Data State */}
      {!isLoading && !error && (!data || !data.assets || data.assets.length === 0) && (
        <div className="text-center text-zinc-500">Not enough liquidation data for analysis</div>
      )}

      {/* Results Table - only show when we have data */}
      {!isLoading && !error && data && data.assets && data.assets.length > 0 && (
        <>

      <div className="text-xs text-zinc-600 dark:text-zinc-400">
        <p>
          <strong>Continuation:</strong> Price moved &gt;{threshold}% in same direction •
          <strong> Reversal:</strong> Price moved &gt;{threshold}% in opposite direction
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-zinc-200 dark:border-zinc-800">
              <th className="text-left py-3 px-4 font-semibold text-zinc-950 dark:text-zinc-50">Asset</th>
              <th className="text-center py-3 px-4 font-semibold text-zinc-950 dark:text-zinc-50" colSpan={2}>
                After SHORT Liquidations
                <div className="text-xs font-normal text-zinc-500">(price was rising)</div>
              </th>
              <th className="text-center py-3 px-4 font-semibold text-zinc-950 dark:text-zinc-50" colSpan={2}>
                After LONG Liquidations
                <div className="text-xs font-normal text-zinc-500">(price was falling)</div>
              </th>
            </tr>
            <tr className="border-b border-zinc-200 dark:border-zinc-800 text-xs text-zinc-600 dark:text-zinc-400">
              <th className="text-left py-2 px-4">Symbol</th>
              <th className="text-center py-2 px-4">Continuation ↑</th>
              <th className="text-center py-2 px-4">Reversal ↓</th>
              <th className="text-center py-2 px-4">Continuation ↓</th>
              <th className="text-center py-2 px-4">Reversal ↑</th>
            </tr>
          </thead>
          <tbody>
            {data.assets.map((asset: any, idx: number) => {
              const shortContinuationPct = parseFloat(asset.shortLiquidations.continuationPercent);
              const shortReversalPct = parseFloat(asset.shortLiquidations.reversalPercent);
              const longContinuationPct = parseFloat(asset.longLiquidations.continuationPercent);
              const longReversalPct = parseFloat(asset.longLiquidations.reversalPercent);

              // Color coding for continuation column: green = high continuation (momentum)
              const getContinuationColor = (continuation: number, reversal: number) => {
                if (continuation + reversal === 0) return 'text-zinc-400';
                const ratio = continuation / (continuation + reversal);
                if (ratio > 0.6) return 'text-green-600 dark:text-green-400 font-semibold';
                if (ratio < 0.4) return 'text-zinc-600 dark:text-zinc-400';
                return 'text-zinc-600 dark:text-zinc-400';
              };

              // Color coding for reversal column: red = high reversal (counter)
              const getReversalColor = (continuation: number, reversal: number) => {
                if (continuation + reversal === 0) return 'text-zinc-400';
                const ratio = reversal / (continuation + reversal);
                if (ratio > 0.6) return 'text-red-600 dark:text-red-400 font-semibold';
                if (ratio < 0.4) return 'text-zinc-600 dark:text-zinc-400';
                return 'text-zinc-600 dark:text-zinc-400';
              };

              return (
                <tr key={asset.symbol} className="border-b border-zinc-100 dark:border-zinc-800/50 hover:bg-zinc-50 dark:hover:bg-zinc-800/30">
                  <td className="py-3 px-4 font-medium text-zinc-950 dark:text-zinc-50">{asset.symbol}</td>

                  {/* SHORT liquidations - Continuation */}
                  <td className={`text-center py-3 px-4 ${getContinuationColor(asset.shortLiquidations.continuation, asset.shortLiquidations.reversal)}`}>
                    {asset.shortLiquidations.total > 0 ? (
                      <>
                        {shortContinuationPct.toFixed(0)}%
                        <div className="text-xs text-zinc-500">({asset.shortLiquidations.continuation}/{asset.shortLiquidations.total})</div>
                      </>
                    ) : '-'}
                  </td>

                  {/* SHORT liquidations - Reversal */}
                  <td className={`text-center py-3 px-4 ${getReversalColor(asset.shortLiquidations.continuation, asset.shortLiquidations.reversal)}`}>
                    {asset.shortLiquidations.total > 0 ? (
                      <>
                        {shortReversalPct.toFixed(0)}%
                        <div className="text-xs text-zinc-500">({asset.shortLiquidations.reversal}/{asset.shortLiquidations.total})</div>
                      </>
                    ) : '-'}
                  </td>

                  {/* LONG liquidations - Continuation */}
                  <td className={`text-center py-3 px-4 ${getContinuationColor(asset.longLiquidations.continuation, asset.longLiquidations.reversal)}`}>
                    {asset.longLiquidations.total > 0 ? (
                      <>
                        {longContinuationPct.toFixed(0)}%
                        <div className="text-xs text-zinc-500">({asset.longLiquidations.continuation}/{asset.longLiquidations.total})</div>
                      </>
                    ) : '-'}
                  </td>

                  {/* LONG liquidations - Reversal */}
                  <td className={`text-center py-3 px-4 ${getReversalColor(asset.longLiquidations.continuation, asset.longLiquidations.reversal)}`}>
                    {asset.longLiquidations.total > 0 ? (
                      <>
                        {longReversalPct.toFixed(0)}%
                        <div className="text-xs text-zinc-500">({asset.longLiquidations.reversal}/{asset.longLiquidations.total})</div>
                      </>
                    ) : '-'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="text-xs text-zinc-600 dark:text-zinc-400 mt-4">
        <p><strong className="text-green-600 dark:text-green-400">Green</strong> = Strong continuation tendency (momentum behavior)</p>
        <p><strong className="text-red-600 dark:text-red-400">Red</strong> = Strong reversal tendency (counter behavior)</p>
        <p className="mt-2">Use this data to choose the right strategy mode for each asset</p>
      </div>
        </>
      )}
    </div>
  );
}
