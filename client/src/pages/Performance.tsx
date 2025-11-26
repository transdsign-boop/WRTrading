import { useQuery, useQueryClient, useMutation, keepPreviousData } from "@tanstack/react-query";
import { TrendingUp, TrendingDown, Edit2, Check, X, RotateCcw, Eye, Plus, Trash2, Users, ChevronDown, ChevronUp, RefreshCw } from "lucide-react";
import { useState, useEffect, useCallback } from "react";
import { useToast } from "@/hooks/use-toast";
import { useCredentialContext } from "@/lib/credential-context";
import { LineChart, Line, XAxis, YAxis, ResponsiveContainer, Tooltip, ReferenceLine } from "recharts";
import { useTheme } from "@/lib/theme-provider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAccount } from "@/hooks/use-account";
import { usePerformance } from "@/hooks/use-performance";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

// Custom hook for low water mark that syncs to database
function useLowWaterMark(credentialId: string | null, currentValue: number) {
  const queryClient = useQueryClient();
  const prefKey = credentialId ? `lowWaterMark_${credentialId}` : null;

  // Fetch from server
  const { data: serverValue } = useQuery({
    queryKey: ["preference", prefKey],
    queryFn: async () => {
      if (!prefKey) return 0;
      const res = await fetch(`/api/preferences/${prefKey}`);
      if (!res.ok) return 0;
      const data = await res.json();
      if (data.value) {
        try {
          return parseFloat(JSON.parse(data.value)) || 0;
        } catch {
          return 0;
        }
      }
      return 0;
    },
    enabled: !!prefKey,
    staleTime: 30 * 1000,
  });

  // Mutation to save
  const saveMutation = useMutation({
    mutationFn: async (value: number) => {
      if (!prefKey) return;
      const res = await fetch(`/api/preferences/${prefKey}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value }),
      });
      if (!res.ok) throw new Error("Failed to save");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["preference", prefKey] });
    },
  });

  const storedValue = serverValue ?? 0;

  // Auto-update if current value is lower (more negative)
  useEffect(() => {
    if (prefKey && currentValue < storedValue) {
      saveMutation.mutate(currentValue);
    }
  }, [currentValue, storedValue, prefKey]);

  const reset = useCallback(() => {
    if (prefKey) {
      saveMutation.mutate(0);
    }
  }, [prefKey, saveMutation]);

  return {
    value: Math.min(storedValue, currentValue),
    reset,
  };
}

interface PositionStats {
  totalOpenPositions: number;
  marginInUse: number;
  totalNotionalExposure: number;
  totalUnrealizedPnl: number;
  winningPositions: number;
  losingPositions: number;
}

interface CredentialPerformanceData {
  credentialId: string;
  credentialName: string;
  initialBalance: number;
  currentBalance: number;
  pnl: number;
  pnlPercent: number;
  maxDrawdown: number;
  maxDrawdownPercent: number;
  config?: any;
  strategies?: any[];
}

interface Investor {
  id: string;
  name: string;
  email?: string;
  notes?: string;
}

interface InvestorAllocation {
  id: string;
  investorId: string;
  credentialId: string;
  allocatedCapital: string;
  startDate: string;
  endDate?: string;
  investor?: Investor;
}

export default function Performance() {
  const { selectedCredentialId, selectedCredential, credentials } = useCredentialContext();
  const { data: account } = useAccount(selectedCredentialId);
  const { data: performance } = usePerformance(selectedCredentialId);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { theme } = useTheme();
  const [isEditingInitialBalance, setIsEditingInitialBalance] = useState(false);
  const [editedInitialBalance, setEditedInitialBalance] = useState("");
  const [dateRange, setDateRange] = useState<string>("all");
  const [lowWaterMarkResetKey, setLowWaterMarkResetKey] = useState(0);
  const [selectedMonth, setSelectedMonth] = useState<string>("");  // Format: "YYYY-MM"

  // State for credential performance table and investor ledger
  const [selectedCredentialForDetails, setSelectedCredentialForDetails] = useState<CredentialPerformanceData | null>(null);
  const [showDetailsDialog, setShowDetailsDialog] = useState(false);
  const [selectedCredentialForInvestors, setSelectedCredentialForInvestors] = useState<string | null>(null);
  const [expandedConfig, setExpandedConfig] = useState<string | null>(null);
  const [newInvestorName, setNewInvestorName] = useState("");
  const [newInvestorCapital, setNewInvestorCapital] = useState("");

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

  // Fetch daily PNL for calendar view
  const { data: dailyPnl = [] } = useQuery<Array<{ date: string; pnl: number; trades: number }>>({
    queryKey: ["daily-pnl", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/performance/by-day?credentialId=${selectedCredentialId}`
        : "/api/trading/performance/by-day";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch daily PNL");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 60000,
    placeholderData: keepPreviousData,
  });

  // Fetch performance summary (income breakdown)
  interface PerformanceSummary {
    realizedPnl: number;
    realizedPnlCount: number;
    fundingFees: number;
    fundingFeeCount: number;
    commissions: number;
    commissionCount: number;
    netPnl: number;
    volume: {
      long: number;
      short: number;
      total: number;
      longTradeCount: number;
      shortTradeCount: number;
      totalTradeCount: number;
    };
  }

  const { data: performanceSummary } = useQuery<PerformanceSummary>({
    queryKey: ["performance-summary", selectedCredentialId],
    queryFn: async () => {
      const res = await fetch(`/api/trading/performance/summary?credentialId=${selectedCredentialId}`);
      if (!res.ok) throw new Error("Failed to fetch performance summary");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 60000,
    placeholderData: keepPreviousData,
  });

  // Fetch performance data for all credentials (for Overall Performance section)
  const { data: credentialPerformanceData = [], isLoading: isLoadingCredentialPerf } = useQuery<CredentialPerformanceData[]>({
    queryKey: ["performance-credentials", credentials.map(c => c.id)],
    queryFn: async () => {
      const results: CredentialPerformanceData[] = [];

      for (const credential of credentials) {
        try {
          const [accountResponse, configResponse, strategiesResponse, balanceHistoryResponse] = await Promise.all([
            fetch(`/api/account?credentialId=${credential.id}`),
            fetch(`/api/trading/config?credentialId=${credential.id}`),
            fetch(`/api/trading/strategies?credentialId=${credential.id}`),
            fetch(`/api/trading/pnl-history?credentialId=${credential.id}`),
          ]);

          if (!accountResponse.ok) continue;

          const accountData = await accountResponse.json();
          const config = configResponse.ok ? await configResponse.json() : null;
          const strategies = strategiesResponse.ok ? await strategiesResponse.json() : [];
          const balanceHistory = balanceHistoryResponse.ok ? await balanceHistoryResponse.json() : [];

          const currentBalance = parseFloat(accountData.totalBalance);
          const credInitialBalance = accountData.initialBalance ? parseFloat(accountData.initialBalance) : currentBalance;
          const pnl = currentBalance - credInitialBalance;
          const pnlPercent = credInitialBalance > 0 ? (pnl / credInitialBalance) * 100 : 0;

          let maxDrawdown = 0;
          let maxDrawdownPercent = 0;
          let lowestBalance = credInitialBalance;

          if (balanceHistory.length > 0) {
            for (const snapshot of balanceHistory) {
              const balance = snapshot.pnl;
              if (balance < lowestBalance) {
                lowestBalance = balance;
              }
            }
            maxDrawdown = credInitialBalance - lowestBalance;
            maxDrawdownPercent = credInitialBalance > 0 ? (maxDrawdown / credInitialBalance) * 100 : 0;
          }

          if (currentBalance < lowestBalance) {
            lowestBalance = currentBalance;
            maxDrawdown = credInitialBalance - lowestBalance;
            maxDrawdownPercent = credInitialBalance > 0 ? (maxDrawdown / credInitialBalance) * 100 : 0;
          }

          results.push({
            credentialId: credential.id,
            credentialName: credential.name,
            initialBalance: credInitialBalance,
            currentBalance,
            pnl,
            pnlPercent,
            maxDrawdown,
            maxDrawdownPercent,
            config,
            strategies,
          });
        } catch (error) {
          console.error(`Failed to fetch performance for ${credential.name}:`, error);
        }
      }

      return results;
    },
    enabled: credentials.length > 0,
    refetchInterval: 30000,
  });

  // Fetch all investors
  const { data: investors = [] } = useQuery<Investor[]>({
    queryKey: ["investors"],
    queryFn: async () => {
      const response = await fetch("/api/investors");
      if (!response.ok) throw new Error("Failed to fetch investors");
      return response.json();
    },
  });

  // Fetch investor allocations for selected credential
  const { data: allocations = [] } = useQuery<InvestorAllocation[]>({
    queryKey: ["investor-allocations", selectedCredentialForInvestors],
    queryFn: async () => {
      if (!selectedCredentialForInvestors) return [];
      const response = await fetch(`/api/investor-allocations?credentialId=${selectedCredentialForInvestors}`);
      if (!response.ok) throw new Error("Failed to fetch allocations");
      const data = await response.json();

      const allocationsWithInvestors = await Promise.all(
        data.map(async (allocation: InvestorAllocation) => {
          const investorResponse = await fetch(`/api/investors`);
          const investors = await investorResponse.json();
          const investor = investors.find((inv: Investor) => inv.id === allocation.investorId);
          return { ...allocation, investor };
        })
      );
      return allocationsWithInvestors;
    },
    enabled: !!selectedCredentialForInvestors,
  });

  // Create investor and allocation mutation
  const addInvestorMutation = useMutation({
    mutationFn: async ({ name, capital, credentialId }: { name: string; capital: string; credentialId: string }) => {
      const investorResponse = await fetch("/api/investors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!investorResponse.ok) throw new Error("Failed to create investor");
      const investor = await investorResponse.json();

      const allocationResponse = await fetch("/api/investor-allocations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          investorId: investor.id,
          credentialId,
          allocatedCapital: capital,
        }),
      });
      if (!allocationResponse.ok) throw new Error("Failed to create allocation");
      return allocationResponse.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["investors"] });
      queryClient.invalidateQueries({ queryKey: ["investor-allocations"] });
      setNewInvestorName("");
      setNewInvestorCapital("");
      toast({
        title: "Investor Added",
        description: "Investor has been added successfully",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Delete allocation mutation
  const deleteAllocationMutation = useMutation({
    mutationFn: async (allocationId: string) => {
      const response = await fetch(`/api/investor-allocations/${allocationId}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error("Failed to delete allocation");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["investor-allocations"] });
      toast({
        title: "Investor Removed",
        description: "Investor allocation has been removed",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Sync income history mutation
  const syncIncomeHistoryMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch(`/api/trading/sync-income-history?credentialId=${selectedCredentialId}`, {
        method: "POST",
      });
      if (!response.ok) throw new Error("Failed to sync income history");
      return response.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["daily-pnl"] });
      toast({
        title: "Income History Synced",
        description: data.message,
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Sync Failed",
        description: error.message,
        variant: "destructive",
      });
    },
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
  const profitPercentage = account?.profitPercentage ?? 0;
  const initialBalance = account?.initialBalance ? parseFloat(account.initialBalance) : 0;
  const gains = account ? parseFloat(account.totalBalance) - initialBalance : 0;

  // Track the lowest unrealized PnL percentage from open positions (low water mark)
  const currentUnrealizedPnlPercent = (() => {
    if (!account || !stats) return 0;
    const accountBalance = parseFloat(account.totalBalance);
    const unrealizedPnl = stats.totalUnrealizedPnl;
    return accountBalance > 0 ? (unrealizedPnl / accountBalance) * 100 : 0;
  })();

  // Use synced low water mark hook
  const lowWaterMark = useLowWaterMark(selectedCredentialId, currentUnrealizedPnlPercent);
  const lowestUnrealizedPnl = lowWaterMark.value;

  const handleResetLowWaterMark = () => {
    lowWaterMark.reset();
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
            const marginInUse = stats?.marginInUse ?? 0;
            const totalBalance = account ? parseFloat(account.totalBalance) : 0;
            const riskExposure = totalBalance > 0
              ? ((marginInUse / totalBalance) * 100)
              : 0;

            const getRiskColor = (exposure: number) => {
              if (exposure < 50) return "bg-lime-400";
              if (exposure < 80) return "bg-yellow-400";
              return "bg-red-500";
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

      {/* PNL Calendar */}
      <section className="space-y-6 md:space-y-8">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase">
            PNL Calendar (Pacific Time)
          </h2>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => syncIncomeHistoryMutation.mutate()}
              disabled={syncIncomeHistoryMutation.isPending}
              className="text-xs text-zinc-500 hover:text-zinc-300"
            >
              <RefreshCw className={`h-3 w-3 mr-1 ${syncIncomeHistoryMutation.isPending ? 'animate-spin' : ''}`} />
              {syncIncomeHistoryMutation.isPending ? 'Syncing...' : 'Sync History'}
            </Button>
          </div>
        </div>
        {dailyPnl.length === 0 ? (
          <div className="text-center text-zinc-500 text-sm py-8">
            <p>No trade history found.</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => syncIncomeHistoryMutation.mutate()}
              disabled={syncIncomeHistoryMutation.isPending}
              className="mt-4"
            >
              <RefreshCw className={`h-3 w-3 mr-1 ${syncIncomeHistoryMutation.isPending ? 'animate-spin' : ''}`} />
              {syncIncomeHistoryMutation.isPending ? 'Syncing...' : 'Sync Historical Data'}
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {(() => {
              // Group data by month
              const monthlyData: Record<string, Array<{ date: string; pnl: number; trades: number }>> = {};
              dailyPnl.forEach(day => {
                const monthKey = day.date.substring(0, 7);
                if (!monthlyData[monthKey]) {
                  monthlyData[monthKey] = [];
                }
                monthlyData[monthKey].push(day);
              });

              // Get sorted months (most recent first)
              const months = Object.keys(monthlyData).sort().reverse();

              // Set default selected month to most recent if not set
              if (!selectedMonth && months.length > 0) {
                // Use effect-like pattern - schedule the state update
                setTimeout(() => setSelectedMonth(months[0]), 0);
              }

              // Get the current selected month's data
              const currentMonthKey = selectedMonth || months[0];
              if (!currentMonthKey || !monthlyData[currentMonthKey]) return null;

              const [year, month] = currentMonthKey.split('-').map(Number);
              const monthName = new Date(year, month - 1).toLocaleString('default', { month: 'long', year: 'numeric' });

              // Create a map of date -> pnl data
              const pnlMap: Record<number, { pnl: number; trades: number }> = {};
              monthlyData[currentMonthKey].forEach(day => {
                const dayNum = parseInt(day.date.split('-')[2]);
                pnlMap[dayNum] = { pnl: day.pnl, trades: day.trades };
              });

              // Get first day of month and total days
              const firstDay = new Date(year, month - 1, 1).getDay();
              const daysInMonth = new Date(year, month, 0).getDate();

              // Calculate month totals
              const monthTotal = monthlyData[currentMonthKey].reduce((sum, d) => sum + d.pnl, 0);
              const monthTrades = monthlyData[currentMonthKey].reduce((sum, d) => sum + d.trades, 0);

              // Create calendar grid
              const weeks: Array<Array<number | null>> = [];
              let currentWeek: Array<number | null> = new Array(firstDay).fill(null);

              for (let day = 1; day <= daysInMonth; day++) {
                currentWeek.push(day);
                if (currentWeek.length === 7) {
                  weeks.push(currentWeek);
                  currentWeek = [];
                }
              }
              if (currentWeek.length > 0) {
                while (currentWeek.length < 7) {
                  currentWeek.push(null);
                }
                weeks.push(currentWeek);
              }

              return (
                <>
                  {/* Month Selector */}
                  <div className="flex items-center justify-between">
                    <Select value={selectedMonth || months[0]} onValueChange={setSelectedMonth}>
                      <SelectTrigger className="w-48">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {months.map(monthKey => {
                          const [y, m] = monthKey.split('-').map(Number);
                          const name = new Date(y, m - 1).toLocaleString('default', { month: 'long', year: 'numeric' });
                          const total = monthlyData[monthKey].reduce((sum, d) => sum + d.pnl, 0);
                          return (
                            <SelectItem key={monthKey} value={monthKey}>
                              <span className="flex items-center gap-2">
                                <span>{name}</span>
                                <span className={`text-xs ${total >= 0 ? 'text-lime-500' : 'text-red-500'}`}>
                                  ({total >= 0 ? '+' : ''}${total.toFixed(0)})
                                </span>
                              </span>
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                    <div className="text-sm">
                      <span className={`font-semibold ${monthTotal >= 0 ? 'text-lime-600 dark:text-lime-400' : 'text-red-600 dark:text-red-400'}`}>
                        {monthTotal >= 0 ? '+' : ''}${monthTotal.toFixed(2)}
                      </span>
                      <span className="text-zinc-500 ml-2">({monthTrades} trades)</span>
                    </div>
                  </div>

                  {/* Calendar */}
                  <div className="bg-zinc-50 dark:bg-zinc-900/50 rounded-lg p-3">
                    {/* Day headers */}
                    <div className="grid grid-cols-7 gap-1 mb-1">
                      {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                        <div key={i} className="text-center text-xs font-medium text-zinc-500 py-1">{d}</div>
                      ))}
                    </div>

                    {/* Calendar grid */}
                    <div className="grid grid-cols-7 gap-1">
                      {weeks.flat().map((day, idx) => {
                        if (day === null) {
                          return <div key={idx} className="h-10 md:h-12" />;
                        }

                        const data = pnlMap[day];
                        const hasTrades = data && data.trades > 0;
                        const pnl = data?.pnl || 0;

                        // Color intensity based on PNL magnitude
                        let bgClass = 'bg-zinc-200 dark:bg-zinc-800';
                        let textClass = 'text-zinc-500';
                        if (hasTrades) {
                          if (pnl > 0) {
                            bgClass = pnl > 50 ? 'bg-lime-600' : pnl > 20 ? 'bg-lime-500' : 'bg-lime-400';
                            textClass = 'text-white';
                          } else if (pnl < 0) {
                            bgClass = pnl < -50 ? 'bg-red-600' : pnl < -20 ? 'bg-red-500' : 'bg-red-400';
                            textClass = 'text-white';
                          } else {
                            bgClass = 'bg-zinc-400 dark:bg-zinc-600';
                            textClass = 'text-white';
                          }
                        }

                        return (
                          <div
                            key={idx}
                            className={`h-10 md:h-12 rounded flex flex-col items-center justify-center ${bgClass} ${textClass}`}
                            title={hasTrades ? `${data.trades} trades: ${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)}` : 'No trades'}
                          >
                            <span className="text-xs font-medium leading-none">{day}</span>
                            {hasTrades && (
                              <span className="text-xs font-bold leading-none mt-0.5">
                                {pnl >= 0 ? '+' : ''}{pnl.toFixed(0)}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Note about data source */}
                  <div className="text-xs text-zinc-500 text-center">
                    Showing realized trading PnL only (excludes transfers, funding fees, and commissions)
                  </div>
                </>
              );
            })()}
          </div>
        )}

        {/* Income Breakdown */}
        {performanceSummary && (
          <div className="mt-8 space-y-6">
            <h3 className="text-sm font-light tracking-widest text-zinc-500 uppercase text-center">
              Income Breakdown
            </h3>

            {/* P&L Summary Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="bg-zinc-50 dark:bg-zinc-900/50 rounded-lg p-4 text-center">
                <div className="text-xs text-zinc-500 mb-1">Realized P&L</div>
                <div className={`text-lg font-semibold ${performanceSummary.realizedPnl >= 0 ? 'text-lime-600 dark:text-lime-400' : 'text-red-600 dark:text-red-400'}`}>
                  {performanceSummary.realizedPnl >= 0 ? '+' : ''}${performanceSummary.realizedPnl.toFixed(2)}
                </div>
                <div className="text-xs text-zinc-500">{performanceSummary.realizedPnlCount.toLocaleString()} trades</div>
              </div>

              <div className="bg-zinc-50 dark:bg-zinc-900/50 rounded-lg p-4 text-center">
                <div className="text-xs text-zinc-500 mb-1">Funding Fees</div>
                <div className={`text-lg font-semibold ${performanceSummary.fundingFees >= 0 ? 'text-lime-600 dark:text-lime-400' : 'text-red-600 dark:text-red-400'}`}>
                  {performanceSummary.fundingFees >= 0 ? '+' : ''}${performanceSummary.fundingFees.toFixed(2)}
                </div>
                <div className="text-xs text-zinc-500">{performanceSummary.fundingFeeCount.toLocaleString()} payments</div>
              </div>

              <div className="bg-zinc-50 dark:bg-zinc-900/50 rounded-lg p-4 text-center">
                <div className="text-xs text-zinc-500 mb-1">Commissions</div>
                <div className={`text-lg font-semibold ${performanceSummary.commissions >= 0 ? 'text-lime-600 dark:text-lime-400' : 'text-red-600 dark:text-red-400'}`}>
                  ${performanceSummary.commissions.toFixed(2)}
                </div>
                <div className="text-xs text-zinc-500">{performanceSummary.commissionCount.toLocaleString()} fees</div>
              </div>

              <div className="bg-zinc-50 dark:bg-zinc-900/50 rounded-lg p-4 text-center border-2 border-zinc-300 dark:border-zinc-700">
                <div className="text-xs text-zinc-500 mb-1">Net P&L</div>
                <div className={`text-lg font-bold ${performanceSummary.netPnl >= 0 ? 'text-lime-600 dark:text-lime-400' : 'text-red-600 dark:text-red-400'}`}>
                  {performanceSummary.netPnl >= 0 ? '+' : ''}${performanceSummary.netPnl.toFixed(2)}
                </div>
                <div className="text-xs text-zinc-500">after all fees</div>
              </div>
            </div>

            {/* Volume Breakdown */}
            <div className="bg-zinc-50 dark:bg-zinc-900/50 rounded-lg p-4">
              <div className="text-xs text-zinc-500 mb-3 text-center">Trading Volume</div>
              <div className="grid grid-cols-3 gap-4 text-center">
                <div>
                  <div className="text-xs text-lime-600 dark:text-lime-400 mb-1">Long Volume</div>
                  <div className="text-lg font-semibold text-zinc-950 dark:text-zinc-50">
                    ${performanceSummary.volume.long.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </div>
                  <div className="text-xs text-zinc-500">{performanceSummary.volume.longTradeCount.toLocaleString()} orders</div>
                </div>
                <div>
                  <div className="text-xs text-red-600 dark:text-red-400 mb-1">Short Volume</div>
                  <div className="text-lg font-semibold text-zinc-950 dark:text-zinc-50">
                    ${performanceSummary.volume.short.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </div>
                  <div className="text-xs text-zinc-500">{performanceSummary.volume.shortTradeCount.toLocaleString()} orders</div>
                </div>
                <div>
                  <div className="text-xs text-zinc-500 mb-1">Total Volume</div>
                  <div className="text-lg font-semibold text-zinc-950 dark:text-zinc-50">
                    ${performanceSummary.volume.total.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </div>
                  <div className="text-xs text-zinc-500">{performanceSummary.volume.totalTradeCount.toLocaleString()} orders</div>
                </div>
              </div>

              {/* Volume ratio bar */}
              {performanceSummary.volume.total > 0 && (
                <div className="mt-4">
                  <div className="h-2 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden flex">
                    <div
                      className="bg-lime-500 h-full transition-all duration-500"
                      style={{ width: `${(performanceSummary.volume.long / performanceSummary.volume.total) * 100}%` }}
                    />
                    <div
                      className="bg-red-500 h-full transition-all duration-500"
                      style={{ width: `${(performanceSummary.volume.short / performanceSummary.volume.total) * 100}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-xs text-zinc-500 mt-1">
                    <span>{((performanceSummary.volume.long / performanceSummary.volume.total) * 100).toFixed(1)}% Long</span>
                    <span>{((performanceSummary.volume.short / performanceSummary.volume.total) * 100).toFixed(1)}% Short</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Win Rate & Low Water Mark Circles */}
      <section className="space-y-6 md:space-y-8">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-12">
          {/* Win Rate Circle */}
          <div className="flex flex-col items-center space-y-4">
            <div className="relative w-36 h-36 md:w-48 md:h-48">
              <svg className="w-full h-full transform -rotate-90" viewBox="0 0 192 192">
                <circle
                  cx="96"
                  cy="96"
                  r="88"
                  fill="none"
                  stroke="rgb(39, 39, 42)"
                  strokeWidth="8"
                />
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
                <circle
                  cx="96"
                  cy="96"
                  r="88"
                  fill="none"
                  stroke="rgb(39, 39, 42)"
                  strokeWidth="8"
                />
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
            <div className="h-2 bg-zinc-900 rounded-full overflow-hidden relative">
              <div
                className="h-full stats-progress-fill bg-lime-400 transition-all duration-1000"
                style={{ width: `${totalTrades > 0 ? (totalWins / totalTrades) * 100 : 0}%` }}
              />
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
            <div className="h-2 bg-zinc-900 rounded-full overflow-hidden relative">
              <div
                className="h-full stats-progress-fill bg-red-500 transition-all duration-1000"
                style={{ width: `${totalTrades > 0 ? (totalLosses / totalTrades) * 100 : 0}%` }}
              />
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
              <div className="absolute left-1/3 top-0 bottom-0 w-px bg-zinc-700" />
              <div
                className={`h-full stats-progress-fill transition-all duration-1000 ${
                  profitFactor >= 1 ? "bg-lime-400" : "bg-red-500"
                }`}
                style={{ width: `${Math.min((profitFactor / 3) * 100, 100)}%` }}
              />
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

      {/* Capital Status */}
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

      {/* Overall Performance - All Credentials */}
      <section className="space-y-12 pt-8 border-t border-zinc-800">
        <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase">
          Overall Performance
        </h2>

        <div className="space-y-6">
          {isLoadingCredentialPerf ? (
            <div className="text-center text-zinc-500 py-8">
              Loading performance data...
            </div>
          ) : credentialPerformanceData.length === 0 ? (
            <div className="text-center text-zinc-500 py-8">
              No performance data available
            </div>
          ) : (
            <div className="space-y-8">
              {credentialPerformanceData.map((perf) => (
                <div
                  key={perf.credentialId}
                  className="pb-6 border-b border-zinc-200 dark:border-zinc-800 last:border-0"
                >
                  <div className="flex items-center justify-between mb-6">
                    <h3 className="text-base font-light tracking-wide text-zinc-950 dark:text-zinc-200">
                      {perf.credentialName}
                    </h3>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setExpandedConfig(expandedConfig === perf.credentialId ? null : perf.credentialId);
                        }}
                        className="text-xs text-zinc-500 hover:text-zinc-300"
                      >
                        {expandedConfig === perf.credentialId ? (
                          <>
                            <ChevronUp className="h-3 w-3 mr-1" />
                            Hide Config
                          </>
                        ) : (
                          <>
                            <ChevronDown className="h-3 w-3 mr-1" />
                            Show Config
                          </>
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setSelectedCredentialForDetails(perf);
                          setShowDetailsDialog(true);
                        }}
                        className="text-xs text-zinc-500 hover:text-zinc-300"
                      >
                        <Eye className="h-3 w-3 mr-1" />
                        View All
                      </Button>
                    </div>
                  </div>

                  {/* Performance Metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-4">
                    <div>
                      <div className="text-xs text-zinc-600 dark:text-zinc-500 mb-1">
                        Starting Account
                      </div>
                      <div className="text-lg font-semibold text-zinc-950 dark:text-zinc-200">
                        ${perf.initialBalance.toFixed(2)}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-zinc-600 dark:text-zinc-500 mb-1">
                        Current Account
                      </div>
                      <div className="text-lg font-semibold text-zinc-950 dark:text-zinc-200">
                        ${perf.currentBalance.toFixed(2)}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-zinc-600 dark:text-zinc-500 mb-1">
                        PnL ($)
                      </div>
                      <div className={`text-lg font-semibold ${
                        perf.pnl >= 0
                          ? "text-lime-600 dark:text-lime-400"
                          : "text-red-600 dark:text-red-400"
                      }`}>
                        {perf.pnl >= 0 ? "+" : ""}${perf.pnl.toFixed(2)}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-zinc-600 dark:text-zinc-500 mb-1">
                        PnL (%)
                      </div>
                      <div className={`text-lg font-semibold ${
                        perf.pnlPercent >= 0
                          ? "text-lime-600 dark:text-lime-400"
                          : "text-red-600 dark:text-red-400"
                      }`}>
                        {perf.pnlPercent >= 0 ? "+" : ""}{perf.pnlPercent.toFixed(2)}%
                      </div>
                    </div>
                  </div>

                  {/* Key Settings - Collapsible */}
                  {perf.config && expandedConfig === perf.credentialId && (
                    <div className="mt-6 pt-6 border-t border-zinc-200 dark:border-zinc-800">
                      <div className="text-xs font-light tracking-widest text-zinc-500 mb-4 uppercase">
                        Configuration
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm mb-4">
                        <div>
                          <div className="text-xs text-zinc-600 dark:text-zinc-500">Max Positions</div>
                          <div className="font-medium text-zinc-950 dark:text-zinc-200">
                            {perf.config.maxConcurrentPositions || "N/A"}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-zinc-600 dark:text-zinc-500">Max Capital/Asset</div>
                          <div className="font-medium text-zinc-950 dark:text-zinc-200">
                            {perf.config.maxCapitalPerAssetPercent || "N/A"}%
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-zinc-600 dark:text-zinc-500">Max Drawdown</div>
                          <div className={`font-medium ${
                            perf.maxDrawdownPercent > 0
                              ? "text-red-600 dark:text-red-400"
                              : "text-zinc-950 dark:text-zinc-200"
                          }`}>
                            {perf.maxDrawdownPercent > 0 ? "-" : ""}{perf.maxDrawdownPercent.toFixed(2)}%
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-zinc-600 dark:text-zinc-500">Active Assets</div>
                          <div className="font-medium text-zinc-950 dark:text-zinc-200">
                            {perf.strategies?.filter((s: any) => s.enabled).length || 0} / {perf.strategies?.length || 0}
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                        <div>
                          <div className="text-xs text-zinc-600 dark:text-zinc-500">Base Position Size</div>
                          <div className="font-medium text-zinc-950 dark:text-zinc-200">
                            {perf.strategies?.[0]?.basePositionSizePercent || "N/A"}%
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-zinc-600 dark:text-zinc-500">Max Position Size</div>
                          <div className="font-medium text-zinc-950 dark:text-zinc-200">
                            {perf.strategies?.[0]?.maxPositionSizePercent || "N/A"}%
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-zinc-600 dark:text-zinc-500">DCA Multiplier</div>
                          <div className="font-medium text-zinc-950 dark:text-zinc-200">
                            {perf.strategies?.[0]?.dcaMultiplier || "N/A"}x
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-zinc-600 dark:text-zinc-500">Trading Status</div>
                          <div className={`font-medium ${
                            perf.config.enabled
                              ? "text-lime-600 dark:text-lime-400"
                              : "text-zinc-600 dark:text-zinc-500"
                          }`}>
                            {perf.config.enabled ? "Enabled" : "Disabled"}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {/* Total Summary */}
              {credentialPerformanceData.length > 1 && (() => {
                const totalInitial = credentialPerformanceData.reduce((sum, p) => sum + p.initialBalance, 0);
                const totalCurrent = credentialPerformanceData.reduce((sum, p) => sum + p.currentBalance, 0);
                const totalPnl = totalCurrent - totalInitial;
                const totalPnlPercent = totalInitial > 0 ? (totalPnl / totalInitial) * 100 : 0;

                return (
                  <div className="pt-8 mt-8 border-t-2 border-zinc-300 dark:border-zinc-700">
                    <h3 className="text-base font-light tracking-wide text-zinc-950 dark:text-zinc-200 mb-6">
                      Combined Total
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-6">
                      <div>
                        <div className="text-xs text-zinc-600 dark:text-zinc-500 mb-1">
                          Total Starting
                        </div>
                        <div className="text-xl font-bold text-zinc-950 dark:text-zinc-200">
                          ${totalInitial.toFixed(2)}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-zinc-600 dark:text-zinc-500 mb-1">
                          Total Current
                        </div>
                        <div className="text-xl font-bold text-zinc-950 dark:text-zinc-200">
                          ${totalCurrent.toFixed(2)}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-zinc-600 dark:text-zinc-500 mb-1">
                          Total PnL ($)
                        </div>
                        <div className={`text-xl font-bold ${
                          totalPnl >= 0
                            ? "text-lime-600 dark:text-lime-400"
                            : "text-red-600 dark:text-red-400"
                        }`}>
                          {totalPnl >= 0 ? "+" : ""}${totalPnl.toFixed(2)}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-zinc-600 dark:text-zinc-500 mb-1">
                          Total PnL (%)
                        </div>
                        <div className={`text-xl font-bold ${
                          totalPnlPercent >= 0
                            ? "text-lime-600 dark:text-lime-400"
                            : "text-red-600 dark:text-red-400"
                        }`}>
                          {totalPnlPercent >= 0 ? "+" : ""}{totalPnlPercent.toFixed(2)}%
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      </section>

      {/* Investor Ledger */}
      <section className="space-y-12">
        <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase">
          Investor Ledger
        </h2>

        <div className="space-y-8">
          {credentialPerformanceData.map((perf) => {
            const credAllocations = selectedCredentialForInvestors === perf.credentialId ? allocations : [];
            const totalAllocated = credAllocations.reduce((sum, a) => sum + parseFloat(a.allocatedCapital), 0);

            return (
              <div key={perf.credentialId} className="pb-6 border-b border-zinc-200 dark:border-zinc-800 last:border-0">
                <div className="flex items-center justify-between mb-6">
                  <h3 className="text-base font-light tracking-wide text-zinc-950 dark:text-zinc-200">
                    {perf.credentialName}
                  </h3>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      if (selectedCredentialForInvestors === perf.credentialId) {
                        setSelectedCredentialForInvestors(null);
                      } else {
                        setSelectedCredentialForInvestors(perf.credentialId);
                      }
                    }}
                    className="text-xs text-zinc-500 hover:text-zinc-300"
                  >
                    <Users className="h-4 w-4 mr-1" />
                    {selectedCredentialForInvestors === perf.credentialId ? "Hide" : "Manage"}
                  </Button>
                </div>

                {selectedCredentialForInvestors === perf.credentialId && (
                  <>
                    {/* Add Investor Form */}
                    <div className="mb-6 pb-6 border-b border-zinc-200 dark:border-zinc-800">
                      <h4 className="text-xs font-light tracking-widest text-zinc-500 uppercase mb-4">Add Investor</h4>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div>
                          <Label htmlFor="investor-name" className="text-xs">Investor Name</Label>
                          <Input
                            id="investor-name"
                            placeholder="John Doe"
                            value={newInvestorName}
                            onChange={(e) => setNewInvestorName(e.target.value)}
                            className="h-8 text-sm"
                          />
                        </div>
                        <div>
                          <Label htmlFor="investor-capital" className="text-xs">Allocated Capital ($)</Label>
                          <Input
                            id="investor-capital"
                            type="number"
                            placeholder="1000"
                            value={newInvestorCapital}
                            onChange={(e) => setNewInvestorCapital(e.target.value)}
                            className="h-8 text-sm"
                          />
                        </div>
                        <div className="flex items-end">
                          <Button
                            size="sm"
                            onClick={() => addInvestorMutation.mutate({
                              name: newInvestorName,
                              capital: newInvestorCapital,
                              credentialId: perf.credentialId,
                            })}
                            disabled={!newInvestorName || !newInvestorCapital || addInvestorMutation.isPending}
                            className="h-8 w-full"
                          >
                            <Plus className="h-3 w-3 mr-1" />
                            Add
                          </Button>
                        </div>
                      </div>
                    </div>

                    {/* Investor List */}
                    {credAllocations.length > 0 ? (
                      <div className="border border-zinc-200 dark:border-zinc-800 rounded overflow-hidden">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Investor</TableHead>
                              <TableHead className="text-right">Capital</TableHead>
                              <TableHead className="text-right">Ownership</TableHead>
                              <TableHead className="text-right">Current Value</TableHead>
                              <TableHead className="text-right">Profit/Loss</TableHead>
                              <TableHead className="w-[50px]"></TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {credAllocations.map((allocation) => {
                              const capital = parseFloat(allocation.allocatedCapital);
                              const ownership = totalAllocated > 0 ? (capital / totalAllocated) * 100 : 0;
                              const currentValue = (perf.currentBalance * ownership) / 100;
                              const profit = currentValue - capital;
                              const profitPercent = capital > 0 ? (profit / capital) * 100 : 0;

                              return (
                                <TableRow key={allocation.id}>
                                  <TableCell className="font-medium">{allocation.investor?.name || "Unknown"}</TableCell>
                                  <TableCell className="text-right">${capital.toFixed(2)}</TableCell>
                                  <TableCell className="text-right">{ownership.toFixed(2)}%</TableCell>
                                  <TableCell className="text-right font-medium">${currentValue.toFixed(2)}</TableCell>
                                  <TableCell className="text-right">
                                    <span className={`font-medium ${
                                      profit >= 0
                                        ? "text-lime-600 dark:text-lime-400"
                                        : "text-red-600 dark:text-red-400"
                                    }`}>
                                      {profit >= 0 ? "+" : ""}${profit.toFixed(2)} ({profitPercent >= 0 ? "+" : ""}{profitPercent.toFixed(2)}%)
                                    </span>
                                  </TableCell>
                                  <TableCell>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => deleteAllocationMutation.mutate(allocation.id)}
                                      disabled={deleteAllocationMutation.isPending}
                                      className="h-7 w-7 p-0"
                                    >
                                      <Trash2 className="h-3 w-3 text-red-500" />
                                    </Button>
                                  </TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                      </div>
                    ) : (
                      <div className="text-center text-zinc-500 py-8 text-sm font-light">
                        No investors added yet
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Settings Details Dialog */}
      <Dialog open={showDetailsDialog} onOpenChange={setShowDetailsDialog}>
        <DialogContent className="max-w-4xl max-h-[80vh]">
          <DialogHeader>
            <DialogTitle>Settings Details</DialogTitle>
            <DialogDescription>
              Complete configuration and strategy details for {selectedCredentialForDetails?.credentialName}
            </DialogDescription>
          </DialogHeader>
          {selectedCredentialForDetails && (
            <ScrollArea className="max-h-[60vh] pr-4">
              <div className="space-y-6 py-4">
                {/* Global Configuration */}
                {selectedCredentialForDetails.config && (
                  <div className="space-y-3">
                    <h4 className="font-medium text-sm text-zinc-950 dark:text-zinc-200 uppercase tracking-wide">
                      Global Settings
                    </h4>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-zinc-50 dark:bg-zinc-900 rounded-lg p-4 border border-zinc-300 dark:border-zinc-800">
                      <div>
                        <span className="text-xs text-zinc-600 dark:text-zinc-500">Max Concurrent Positions</span>
                        <p className="font-medium text-zinc-950 dark:text-zinc-200">
                          {selectedCredentialForDetails.config.maxConcurrentPositions}
                        </p>
                      </div>
                      <div>
                        <span className="text-xs text-zinc-600 dark:text-zinc-500">Max Capital Per Asset</span>
                        <p className="font-medium text-zinc-950 dark:text-zinc-200">
                          {selectedCredentialForDetails.config.maxCapitalPerAssetPercent}%
                        </p>
                      </div>
                      <div>
                        <span className="text-xs text-zinc-600 dark:text-zinc-500">Max Drawdown</span>
                        <p className={`font-medium ${
                          selectedCredentialForDetails.maxDrawdownPercent > 0
                            ? "text-red-600 dark:text-red-400"
                            : "text-zinc-950 dark:text-zinc-200"
                        }`}>
                          {selectedCredentialForDetails.maxDrawdownPercent > 0 ? "-" : ""}{selectedCredentialForDetails.maxDrawdownPercent.toFixed(2)}%
                        </p>
                      </div>
                      <div>
                        <span className="text-xs text-zinc-600 dark:text-zinc-500">Hedge Mode</span>
                        <p className="font-medium text-zinc-950 dark:text-zinc-200">
                          {selectedCredentialForDetails.config.hedgeModeEnabled ? "Enabled" : "Disabled"}
                        </p>
                      </div>
                      <div>
                        <span className="text-xs text-zinc-600 dark:text-zinc-500">Trading Status</span>
                        <p className="font-medium text-zinc-950 dark:text-zinc-200">
                          {selectedCredentialForDetails.config.enabled ? "Enabled" : "Disabled"}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Asset Strategies */}
                {selectedCredentialForDetails.strategies && selectedCredentialForDetails.strategies.length > 0 && (
                  <div className="space-y-3">
                    <h4 className="font-medium text-sm text-zinc-950 dark:text-zinc-200 uppercase tracking-wide">
                      Asset Strategies ({selectedCredentialForDetails.strategies.length})
                    </h4>
                    <div className="space-y-2">
                      {selectedCredentialForDetails.strategies.map((strategy: any, idx: number) => (
                        <div
                          key={idx}
                          className="bg-zinc-50 dark:bg-zinc-900 rounded-lg p-4 border border-zinc-300 dark:border-zinc-800"
                        >
                          <div className="flex items-center justify-between mb-3">
                            <h5 className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.symbol}</h5>
                            <span className={`text-xs px-2 py-1 rounded-full ${
                              strategy.enabled
                                ? "bg-lime-500/10 text-black dark:text-lime-400 border border-zinc-300 dark:border-lime-500/20"
                                : "bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 border border-zinc-300 dark:border-zinc-700"
                            }`}>
                              {strategy.enabled ? "Enabled" : "Disabled"}
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-3 text-sm">
                            <div>
                              <span className="text-xs text-zinc-600 dark:text-zinc-500">Leverage</span>
                              <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.leverage}x</p>
                            </div>
                            <div>
                              <span className="text-xs text-zinc-600 dark:text-zinc-500">Margin Type</span>
                              <p className="font-medium text-zinc-950 dark:text-zinc-200 capitalize">{strategy.marginType}</p>
                            </div>
                            <div>
                              <span className="text-xs text-zinc-600 dark:text-zinc-500">Base Position</span>
                              <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.basePositionSizePercent}%</p>
                            </div>
                            <div>
                              <span className="text-xs text-zinc-600 dark:text-zinc-500">Take Profit</span>
                              <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.takeProfitPercent}%</p>
                            </div>
                            <div>
                              <span className="text-xs text-zinc-600 dark:text-zinc-500">Stop Loss</span>
                              <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.stopLossPercent}%</p>
                            </div>
                            <div>
                              <span className="text-xs text-zinc-600 dark:text-zinc-500">DCA Multiplier</span>
                              <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.dcaMultiplier}x</p>
                            </div>
                            <div>
                              <span className="text-xs text-zinc-600 dark:text-zinc-500">Max Position</span>
                              <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.maxPositionSizePercent}%</p>
                            </div>
                            <div>
                              <span className="text-xs text-zinc-600 dark:text-zinc-500">Min Percentile</span>
                              <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.minLiquidationPercentile}</p>
                            </div>
                            <div>
                              <span className="text-xs text-zinc-600 dark:text-zinc-500">Cooldown</span>
                              <p className="font-medium text-zinc-950 dark:text-zinc-200">{strategy.cooldownSeconds}s</p>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </ScrollArea>
          )}
          <div className="flex justify-end">
            <Button
              variant="outline"
              onClick={() => {
                setShowDetailsDialog(false);
                setSelectedCredentialForDetails(null);
              }}
            >
              Close
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
