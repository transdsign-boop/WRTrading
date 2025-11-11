import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Plus, Pencil, Trash2, TrendingUp, TrendingDown } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";

interface PerformanceData {
  credentialId: string;
  credentialName: string;
  initialBalance: number;
  currentBalance: number;
  pnl: number;
  pnlPercent: number;
  startDate: string;
  daysSince: number;
  isActive: boolean;
  tradingEnabled: boolean;
}

interface Investor {
  id: string;
  name: string;
  email: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

interface InvestorAllocation {
  id: string;
  investorId: string;
  credentialId: string;
  allocatedCapital: string;
  startDate: string;
  endDate: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

interface Credential {
  id: string;
  name: string;
  exchange: string;
  isActive: boolean;
  createdAt: string;
}

export default function Performance() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [investorDialogOpen, setInvestorDialogOpen] = useState(false);
  const [allocationDialogOpen, setAllocationDialogOpen] = useState(false);
  const [editingInvestor, setEditingInvestor] = useState<Investor | null>(null);
  const [newInvestor, setNewInvestor] = useState({ name: "", email: "", notes: "" });
  const [newAllocation, setNewAllocation] = useState({
    investorId: "",
    credentialId: "",
    allocatedCapital: "",
    notes: "",
  });
  const [selectedCredentialForAllocations, setSelectedCredentialForAllocations] = useState<string | null>(null);

  // Fetch performance data
  const { data: performanceData = [], isLoading: performanceLoading } = useQuery<PerformanceData[]>({
    queryKey: ["performance-credentials"],
    queryFn: async () => {
      const res = await fetch("/api/performance/credentials");
      if (!res.ok) throw new Error("Failed to fetch performance data");
      return res.json();
    },
    refetchInterval: 30000, // Refresh every 30 seconds
  });

  // Fetch all investors
  const { data: investors = [] } = useQuery<Investor[]>({
    queryKey: ["investors"],
    queryFn: async () => {
      const res = await fetch("/api/investors");
      if (!res.ok) throw new Error("Failed to fetch investors");
      return res.json();
    },
  });

  // Fetch allocations (filtered by selected credential)
  const { data: allocations = [] } = useQuery<InvestorAllocation[]>({
    queryKey: ["investor-allocations", selectedCredentialForAllocations],
    queryFn: async () => {
      const url = selectedCredentialForAllocations
        ? `/api/investor-allocations?credentialId=${selectedCredentialForAllocations}`
        : "/api/investor-allocations";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch allocations");
      return res.json();
    },
    enabled: true,
  });

  // Fetch credentials for allocation selection
  const { data: credentials = [] } = useQuery<Credential[]>({
    queryKey: ["credentials"],
    queryFn: async () => {
      const res = await fetch("/api/credentials");
      if (!res.ok) throw new Error("Failed to fetch credentials");
      return res.json();
    },
  });

  // Create investor mutation
  const createInvestorMutation = useMutation({
    mutationFn: async (investor: { name: string; email: string; notes: string }) => {
      const res = await fetch("/api/investors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(investor),
      });
      if (!res.ok) throw new Error("Failed to create investor");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["investors"] });
      setInvestorDialogOpen(false);
      setNewInvestor({ name: "", email: "", notes: "" });
      toast({ title: "Success", description: "Investor created successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  // Delete investor mutation
  const deleteInvestorMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/investors/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete investor");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["investors"] });
      queryClient.invalidateQueries({ queryKey: ["investor-allocations"] });
      toast({ title: "Success", description: "Investor deleted successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  // Create allocation mutation
  const createAllocationMutation = useMutation({
    mutationFn: async (allocation: {
      investorId: string;
      credentialId: string;
      allocatedCapital: string;
      notes: string;
    }) => {
      const res = await fetch("/api/investor-allocations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(allocation),
      });
      if (!res.ok) throw new Error("Failed to create allocation");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["investor-allocations"] });
      setAllocationDialogOpen(false);
      setNewAllocation({ investorId: "", credentialId: "", allocatedCapital: "", notes: "" });
      toast({ title: "Success", description: "Allocation created successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  // Delete allocation mutation
  const deleteAllocationMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/investor-allocations/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete allocation");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["investor-allocations"] });
      toast({ title: "Success", description: "Allocation deleted successfully" });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  // Calculate investor performance
  const getInvestorPerformance = (allocation: InvestorAllocation) => {
    const credentialPerf = performanceData.find((p) => p.credentialId === allocation.credentialId);
    if (!credentialPerf) return null;

    const allocatedAmount = parseFloat(allocation.allocatedCapital);
    const proportionOfTotal = credentialPerf.initialBalance > 0
      ? allocatedAmount / credentialPerf.initialBalance
      : 0;
    const investorPnl = credentialPerf.pnl * proportionOfTotal;
    const investorCurrentValue = allocatedAmount + investorPnl;

    return {
      allocatedAmount,
      currentValue: investorCurrentValue,
      pnl: investorPnl,
      pnlPercent: credentialPerf.pnlPercent,
    };
  };

  return (
    <div className="space-y-6">
      {/* Credentials Performance Snapshot */}
      <Card>
        <CardHeader>
          <CardTitle>Account Performance</CardTitle>
          <CardDescription className="dark:text-gray-300">
            Overview of all trading credentials with P&L tracking
          </CardDescription>
        </CardHeader>
        <CardContent>
          {performanceLoading ? (
            <div className="text-center py-8 text-muted-foreground dark:text-gray-300">
              Loading performance data...
            </div>
          ) : performanceData.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground dark:text-gray-300">
              No credentials found
            </div>
          ) : (
            <div className="space-y-4">
              {performanceData.map((perf) => (
                <div
                  key={perf.credentialId}
                  className="p-4 rounded-lg border hover-elevate"
                >
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-3">
                      <h3 className="font-semibold dark:text-white">{perf.credentialName}</h3>
                      <Badge variant={perf.tradingEnabled ? "default" : "secondary"}>
                        {perf.tradingEnabled ? "Trading" : "Inactive"}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      {perf.pnl >= 0 ? (
                        <TrendingUp className="w-4 h-4 text-green-500" />
                      ) : (
                        <TrendingDown className="w-4 h-4 text-red-500" />
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-sm">
                    <div>
                      <p className="text-muted-foreground dark:text-gray-400 text-xs">Initial Balance</p>
                      <p className="font-mono font-semibold dark:text-white">
                        ${perf.initialBalance.toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground dark:text-gray-400 text-xs">Current Balance</p>
                      <p className="font-mono font-semibold dark:text-white">
                        ${perf.currentBalance.toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground dark:text-gray-400 text-xs">P&L</p>
                      <p
                        className={`font-mono font-semibold ${
                          perf.pnl >= 0 ? "text-green-500" : "text-red-500"
                        }`}
                      >
                        {perf.pnl >= 0 ? "+" : ""}${perf.pnl.toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground dark:text-gray-400 text-xs">P&L %</p>
                      <p
                        className={`font-mono font-semibold ${
                          perf.pnlPercent >= 0 ? "text-green-500" : "text-red-500"
                        }`}
                      >
                        {perf.pnlPercent >= 0 ? "+" : ""}
                        {perf.pnlPercent.toFixed(2)}%
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground dark:text-gray-400 text-xs">Days Trading</p>
                      <p className="font-mono font-semibold dark:text-white">
                        {perf.daysSince} days
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Investor Management Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Investors List */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Investors</CardTitle>
                <CardDescription className="dark:text-gray-300">
                  Manage investor accounts
                </CardDescription>
              </div>
              <Dialog open={investorDialogOpen} onOpenChange={setInvestorDialogOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline">
                    <Plus className="w-4 h-4 mr-2" />
                    Add Investor
                  </Button>
                </DialogTrigger>
                <DialogContent className="dark:bg-zinc-900 dark:border-zinc-800">
                  <DialogHeader>
                    <DialogTitle className="dark:text-white">Add New Investor</DialogTitle>
                    <DialogDescription className="dark:text-gray-400">
                      Create a new investor profile for tracking allocations
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4">
                    <div>
                      <Label htmlFor="investor-name" className="dark:text-white">Name</Label>
                      <Input
                        id="investor-name"
                        value={newInvestor.name}
                        onChange={(e) => setNewInvestor({ ...newInvestor, name: e.target.value })}
                        placeholder="Investor name"
                        className="dark:bg-zinc-800 dark:border-zinc-700 dark:text-white"
                      />
                    </div>
                    <div>
                      <Label htmlFor="investor-email" className="dark:text-white">Email (optional)</Label>
                      <Input
                        id="investor-email"
                        type="email"
                        value={newInvestor.email}
                        onChange={(e) => setNewInvestor({ ...newInvestor, email: e.target.value })}
                        placeholder="investor@example.com"
                        className="dark:bg-zinc-800 dark:border-zinc-700 dark:text-white"
                      />
                    </div>
                    <div>
                      <Label htmlFor="investor-notes" className="dark:text-white">Notes (optional)</Label>
                      <Textarea
                        id="investor-notes"
                        value={newInvestor.notes}
                        onChange={(e) => setNewInvestor({ ...newInvestor, notes: e.target.value })}
                        placeholder="Additional notes..."
                        className="dark:bg-zinc-800 dark:border-zinc-700 dark:text-white"
                      />
                    </div>
                  </div>
                  <DialogFooter>
                    <Button
                      onClick={() => createInvestorMutation.mutate(newInvestor)}
                      disabled={!newInvestor.name || createInvestorMutation.isPending}
                    >
                      Create Investor
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {investors.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground dark:text-gray-300">
                  No investors yet. Add one to get started.
                </div>
              ) : (
                investors.map((investor) => (
                  <div
                    key={investor.id}
                    className="flex items-center justify-between p-3 rounded-lg border hover-elevate"
                  >
                    <div className="flex-1">
                      <p className="font-semibold dark:text-white">{investor.name}</p>
                      {investor.email && (
                        <p className="text-sm text-muted-foreground dark:text-gray-400">
                          {investor.email}
                        </p>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        if (confirm(`Delete investor ${investor.name}? This will also delete all their allocations.`)) {
                          deleteInvestorMutation.mutate(investor.id);
                        }
                      }}
                    >
                      <Trash2 className="w-4 h-4 text-red-500" />
                    </Button>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>

        {/* Allocations List */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Investor Allocations</CardTitle>
                <CardDescription className="dark:text-gray-300">
                  Track capital allocations per investor
                </CardDescription>
              </div>
              <Dialog open={allocationDialogOpen} onOpenChange={setAllocationDialogOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" disabled={investors.length === 0}>
                    <Plus className="w-4 h-4 mr-2" />
                    Add Allocation
                  </Button>
                </DialogTrigger>
                <DialogContent className="dark:bg-zinc-900 dark:border-zinc-800">
                  <DialogHeader>
                    <DialogTitle className="dark:text-white">Add Allocation</DialogTitle>
                    <DialogDescription className="dark:text-gray-400">
                      Assign capital to an investor for a specific credential
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4">
                    <div>
                      <Label htmlFor="allocation-investor" className="dark:text-white">Investor</Label>
                      <Select
                        value={newAllocation.investorId}
                        onValueChange={(value) =>
                          setNewAllocation({ ...newAllocation, investorId: value })
                        }
                      >
                        <SelectTrigger className="dark:bg-zinc-800 dark:border-zinc-700 dark:text-white">
                          <SelectValue placeholder="Select investor" />
                        </SelectTrigger>
                        <SelectContent className="dark:bg-zinc-800 dark:border-zinc-700">
                          {investors.map((inv) => (
                            <SelectItem key={inv.id} value={inv.id} className="dark:text-white">
                              {inv.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="allocation-credential" className="dark:text-white">Credential</Label>
                      <Select
                        value={newAllocation.credentialId}
                        onValueChange={(value) =>
                          setNewAllocation({ ...newAllocation, credentialId: value })
                        }
                      >
                        <SelectTrigger className="dark:bg-zinc-800 dark:border-zinc-700 dark:text-white">
                          <SelectValue placeholder="Select credential" />
                        </SelectTrigger>
                        <SelectContent className="dark:bg-zinc-800 dark:border-zinc-700">
                          {credentials.map((cred) => (
                            <SelectItem key={cred.id} value={cred.id} className="dark:text-white">
                              {cred.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="allocation-capital" className="dark:text-white">Allocated Capital ($)</Label>
                      <Input
                        id="allocation-capital"
                        type="number"
                        step="0.01"
                        value={newAllocation.allocatedCapital}
                        onChange={(e) =>
                          setNewAllocation({ ...newAllocation, allocatedCapital: e.target.value })
                        }
                        placeholder="1000.00"
                        className="dark:bg-zinc-800 dark:border-zinc-700 dark:text-white"
                      />
                    </div>
                    <div>
                      <Label htmlFor="allocation-notes" className="dark:text-white">Notes (optional)</Label>
                      <Textarea
                        id="allocation-notes"
                        value={newAllocation.notes}
                        onChange={(e) =>
                          setNewAllocation({ ...newAllocation, notes: e.target.value })
                        }
                        placeholder="Additional notes..."
                        className="dark:bg-zinc-800 dark:border-zinc-700 dark:text-white"
                      />
                    </div>
                  </div>
                  <DialogFooter>
                    <Button
                      onClick={() => createAllocationMutation.mutate(newAllocation)}
                      disabled={
                        !newAllocation.investorId ||
                        !newAllocation.credentialId ||
                        !newAllocation.allocatedCapital ||
                        createAllocationMutation.isPending
                      }
                    >
                      Create Allocation
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>
          </CardHeader>
          <CardContent>
            <div className="mb-4">
              <Label className="dark:text-white text-sm">Filter by Credential</Label>
              <Select
                value={selectedCredentialForAllocations || "all"}
                onValueChange={(value) =>
                  setSelectedCredentialForAllocations(value === "all" ? null : value)
                }
              >
                <SelectTrigger className="dark:bg-zinc-800 dark:border-zinc-700 dark:text-white">
                  <SelectValue placeholder="All credentials" />
                </SelectTrigger>
                <SelectContent className="dark:bg-zinc-800 dark:border-zinc-700">
                  <SelectItem value="all" className="dark:text-white">
                    All credentials
                  </SelectItem>
                  {credentials.map((cred) => (
                    <SelectItem key={cred.id} value={cred.id} className="dark:text-white">
                      {cred.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              {allocations.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground dark:text-gray-300">
                  No allocations yet. Add one to get started.
                </div>
              ) : (
                allocations.map((allocation) => {
                  const investor = investors.find((inv) => inv.id === allocation.investorId);
                  const credential = credentials.find((cred) => cred.id === allocation.credentialId);
                  const performance = getInvestorPerformance(allocation);

                  return (
                    <div
                      key={allocation.id}
                      className="p-3 rounded-lg border hover-elevate"
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div>
                          <p className="font-semibold dark:text-white">{investor?.name || "Unknown"}</p>
                          <p className="text-sm text-muted-foreground dark:text-gray-400">
                            {credential?.name || "Unknown"}
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            if (confirm(`Delete this allocation for ${investor?.name}?`)) {
                              deleteAllocationMutation.mutate(allocation.id);
                            }
                          }}
                        >
                          <Trash2 className="w-4 h-4 text-red-500" />
                        </Button>
                      </div>
                      {performance && (
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <p className="text-muted-foreground dark:text-gray-400">Allocated</p>
                            <p className="font-mono font-semibold dark:text-white">
                              ${performance.allocatedAmount.toFixed(2)}
                            </p>
                          </div>
                          <div>
                            <p className="text-muted-foreground dark:text-gray-400">Current Value</p>
                            <p className="font-mono font-semibold dark:text-white">
                              ${performance.currentValue.toFixed(2)}
                            </p>
                          </div>
                          <div>
                            <p className="text-muted-foreground dark:text-gray-400">P&L</p>
                            <p
                              className={`font-mono font-semibold ${
                                performance.pnl >= 0 ? "text-green-500" : "text-red-500"
                              }`}
                            >
                              {performance.pnl >= 0 ? "+" : ""}${performance.pnl.toFixed(2)}
                            </p>
                          </div>
                          <div>
                            <p className="text-muted-foreground dark:text-gray-400">P&L %</p>
                            <p
                              className={`font-mono font-semibold ${
                                performance.pnlPercent >= 0 ? "text-green-500" : "text-red-500"
                              }`}
                            >
                              {performance.pnlPercent >= 0 ? "+" : ""}
                              {performance.pnlPercent.toFixed(2)}%
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
