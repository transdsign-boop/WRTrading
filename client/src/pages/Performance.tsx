import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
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
import { useCredentialContext } from "@/lib/credential-context";
import { Eye, Plus, Trash2, Users, ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";
import { useToast } from "@/hooks/use-toast";

interface PerformanceData {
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
  const { credentials } = useCredentialContext();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [selectedCredential, setSelectedCredential] = useState<PerformanceData | null>(null);
  const [showDetailsDialog, setShowDetailsDialog] = useState(false);
  const [showInvestorDialog, setShowInvestorDialog] = useState(false);
  const [selectedCredentialForInvestors, setSelectedCredentialForInvestors] = useState<string | null>(null);
  const [expandedConfig, setExpandedConfig] = useState<string | null>(null);
  const [newInvestorName, setNewInvestorName] = useState("");
  const [newInvestorCapital, setNewInvestorCapital] = useState("");

  // Fetch performance data by getting current balance for each credential
  const { data: performanceData = [], isLoading } = useQuery<PerformanceData[]>({
    queryKey: ["performance-credentials", credentials.map(c => c.id)],
    queryFn: async () => {
      const results: PerformanceData[] = [];

      for (const credential of credentials) {
        try {
          // Fetch current account info, config, strategies, and balance history for this credential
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
          const initialBalance = accountData.initialBalance ? parseFloat(accountData.initialBalance) : currentBalance;
          const pnl = currentBalance - initialBalance;
          const pnlPercent = initialBalance > 0 ? (pnl / initialBalance) * 100 : 0;

          // Calculate max drawdown - lowest point from initial balance
          let maxDrawdown = 0;
          let maxDrawdownPercent = 0;
          let lowestBalance = initialBalance;

          if (balanceHistory.length > 0) {
            // Find the lowest balance point
            for (const snapshot of balanceHistory) {
              const balance = snapshot.pnl;
              if (balance < lowestBalance) {
                lowestBalance = balance;
              }
            }

            // Calculate drawdown from initial to lowest
            maxDrawdown = initialBalance - lowestBalance;
            maxDrawdownPercent = initialBalance > 0 ? (maxDrawdown / initialBalance) * 100 : 0;
          }

          // Also check current balance in case it's the lowest
          if (currentBalance < lowestBalance) {
            lowestBalance = currentBalance;
            maxDrawdown = initialBalance - lowestBalance;
            maxDrawdownPercent = initialBalance > 0 ? (maxDrawdown / initialBalance) * 100 : 0;
          }

          results.push({
            credentialId: credential.id,
            credentialName: credential.name,
            initialBalance,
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
    refetchInterval: 30000, // Refresh every 30 seconds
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

      // Fetch investor details for each allocation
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
      // First, create the investor
      const investorResponse = await fetch("/api/investors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!investorResponse.ok) throw new Error("Failed to create investor");
      const investor = await investorResponse.json();

      // Then, create the allocation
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

  return (
    <div className="space-y-12">
      <div>
        <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase mb-8">
          Overall Performance
        </h2>

        <div className="space-y-6">
          {isLoading ? (
            <div className="text-center text-zinc-500 py-8">
              Loading performance data...
            </div>
          ) : performanceData.length === 0 ? (
            <div className="text-center text-zinc-500 py-8">
              No performance data available
            </div>
          ) : (
            <div className="space-y-8">
              {performanceData.map((perf) => (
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
                          setSelectedCredential(perf);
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
              {performanceData.length > 1 && (() => {
                const totalInitial = performanceData.reduce((sum, p) => sum + p.initialBalance, 0);
                const totalCurrent = performanceData.reduce((sum, p) => sum + p.currentBalance, 0);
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
      </div>

      {/* Investor Ledger */}
      <div>
        <h2 className="text-sm font-light tracking-widest text-zinc-500 uppercase mb-8">
          Investor Ledger
        </h2>

        <div className="space-y-8">
          {performanceData.map((perf) => {
            // Get allocations for this credential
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
      </div>

      {/* Settings Details Dialog */}
      <Dialog open={showDetailsDialog} onOpenChange={setShowDetailsDialog}>
        <DialogContent className="max-w-4xl max-h-[80vh]">
          <DialogHeader>
            <DialogTitle>Settings Details</DialogTitle>
            <DialogDescription>
              Complete configuration and strategy details for {selectedCredential?.credentialName}
            </DialogDescription>
          </DialogHeader>
          {selectedCredential && (
            <ScrollArea className="max-h-[60vh] pr-4">
              <div className="space-y-6 py-4">
                {/* Global Configuration */}
                {selectedCredential.config && (
                  <div className="space-y-3">
                    <h4 className="font-medium text-sm text-zinc-950 dark:text-zinc-200 uppercase tracking-wide">
                      Global Settings
                    </h4>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-zinc-50 dark:bg-zinc-900 rounded-lg p-4 border border-zinc-300 dark:border-zinc-800">
                      <div>
                        <span className="text-xs text-zinc-600 dark:text-zinc-500">Max Concurrent Positions</span>
                        <p className="font-medium text-zinc-950 dark:text-zinc-200">
                          {selectedCredential.config.maxConcurrentPositions}
                        </p>
                      </div>
                      <div>
                        <span className="text-xs text-zinc-600 dark:text-zinc-500">Max Capital Per Asset</span>
                        <p className="font-medium text-zinc-950 dark:text-zinc-200">
                          {selectedCredential.config.maxCapitalPerAssetPercent}%
                        </p>
                      </div>
                      <div>
                        <span className="text-xs text-zinc-600 dark:text-zinc-500">Max Drawdown</span>
                        <p className={`font-medium ${
                          selectedCredential.maxDrawdownPercent > 0
                            ? "text-red-600 dark:text-red-400"
                            : "text-zinc-950 dark:text-zinc-200"
                        }`}>
                          {selectedCredential.maxDrawdownPercent > 0 ? "-" : ""}{selectedCredential.maxDrawdownPercent.toFixed(2)}%
                        </p>
                      </div>
                      <div>
                        <span className="text-xs text-zinc-600 dark:text-zinc-500">Hedge Mode</span>
                        <p className="font-medium text-zinc-950 dark:text-zinc-200">
                          {selectedCredential.config.hedgeModeEnabled ? "Enabled" : "Disabled"}
                        </p>
                      </div>
                      <div>
                        <span className="text-xs text-zinc-600 dark:text-zinc-500">Trading Status</span>
                        <p className="font-medium text-zinc-950 dark:text-zinc-200">
                          {selectedCredential.config.enabled ? "Enabled" : "Disabled"}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Asset Strategies */}
                {selectedCredential.strategies && selectedCredential.strategies.length > 0 && (
                  <div className="space-y-3">
                    <h4 className="font-medium text-sm text-zinc-950 dark:text-zinc-200 uppercase tracking-wide">
                      Asset Strategies ({selectedCredential.strategies.length})
                    </h4>
                    <div className="space-y-2">
                      {selectedCredential.strategies.map((strategy: any, idx: number) => (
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
                setSelectedCredential(null);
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
