import { useState } from "react";
import { Switch, Route, Link, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider, Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/lib/theme-provider";
import Home from "@/pages/Home";
import Stats from "@/pages/Stats";
import InnerWorkings from "@/pages/InnerWorkings";
import NotFound from "@/pages/not-found";
import { LiveLiquidations } from "@/components/LiveLiquidations";
import { PositionNotifications } from "@/components/PositionNotifications";
import { cn } from "@/lib/utils";
import { Play, Square, AlertTriangle, FileText, Sun, Moon } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useTheme } from "@/lib/theme-provider";
import { useGlobalErrorHandler } from "@/hooks/use-global-error-handler";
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
import { ErrorLogDialog } from "@/components/ErrorLogDialog";

const navItems = [
  { path: "/", label: "Active Trades" },
  { path: "/stats", label: "Stats" },
  { path: "/inner-workings", label: "Inner Workings" },
];

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/stats" component={Stats} />
      <Route path="/inner-workings" component={InnerWorkings} />
      <Route component={NotFound} />
    </Switch>
  );
}

function FloatingNav() {
  const [location] = useLocation();

  return (
    <nav className="fixed top-4 sm:top-8 left-1/2 -translate-x-1/2 z-50 flex items-center gap-4 sm:gap-12 px-4">
      {navItems.map((item) => {
        const isActive = location === item.path;

        return (
          <Link key={item.path} href={item.path}>
            <button
              className={cn(
                "text-xs sm:text-sm font-light tracking-wide transition-all duration-300 whitespace-nowrap",
                isActive
                  ? "text-foreground scale-105"
                  : "text-zinc-500 hover:text-zinc-300 dark:text-zinc-500 dark:hover:text-zinc-300 light:text-zinc-400 light:hover:text-zinc-600"
              )}
            >
              {item.label}
            </button>
          </Link>
        );
      })}
    </nav>
  );
}

interface TradingStatus {
  isRunning: boolean;
  tradingEnabled: boolean;
  openPositions: number;
  totalCapitalDeployed: number;
  positionMonitorStatus: {
    isMonitoring: boolean;
    intervalMs: number;
  };
}

function CompactTradingControls() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { theme, setTheme } = useTheme();
  const [showErrorLog, setShowErrorLog] = useState(false);

  const { data: status } = useQuery<TradingStatus>({
    queryKey: ["trading-status"],
    queryFn: async () => {
      const res = await fetch("/api/trading/status");
      if (!res.ok) throw new Error("Failed to fetch trading status");
      return res.json();
    },
    refetchInterval: 5000,
  });

  const startMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/trading/start", { method: "POST" });
      if (!res.ok) throw new Error("Failed to start trading");
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: "Trading Started",
        description: "Trading engine is now active",
      });
      queryClient.invalidateQueries({ queryKey: ["trading-status"] });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const stopMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/trading/stop", { method: "POST" });
      if (!res.ok) throw new Error("Failed to stop trading");
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: "Trading Stopped",
        description: "Trading engine has been stopped",
      });
      queryClient.invalidateQueries({ queryKey: ["trading-status"] });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const emergencyStopMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/trading/emergency-stop", { method: "POST" });
      if (!res.ok) throw new Error("Failed to execute emergency stop");
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: "Emergency Stop Executed",
        description: "All positions have been closed and trading is disabled",
        variant: "destructive",
      });
      queryClient.invalidateQueries({ queryKey: ["trading-status"] });
      queryClient.invalidateQueries({ queryKey: ["trading-positions"] });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const isActive = status?.isRunning && status?.tradingEnabled;

  return (
    <div className="fixed top-14 sm:top-20 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 sm:gap-3 px-4">
      {/* Status Indicator */}
      <div className="flex items-center gap-1 sm:gap-2">
        <div className={`w-3 h-1.5 rounded-sm transition-colors ${isActive ? "bg-lime-400 animate-pulse trading-status-indicator" : "bg-zinc-700 dark:bg-zinc-700 light:bg-zinc-300"}`} />
        <span className="text-[10px] sm:text-xs text-zinc-600 dark:text-zinc-600 light:text-zinc-500 tracking-wide">
          {isActive ? "ACTIVE" : "INACTIVE"}
        </span>
      </div>

      {/* Control Buttons */}
      {!isActive ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              onClick={() => startMutation.mutate()}
              disabled={startMutation.isPending}
              className="flex items-center gap-1 text-xs text-zinc-500 hover:text-lime-400 transition-colors disabled:opacity-50 dark:text-zinc-500 dark:hover:text-lime-400 light:text-zinc-400 light:hover:text-lime-600"
            >
              <Play className="w-3 h-3" />
            </button>
          </TooltipTrigger>
          <TooltipContent>
            <p>Start Trading</p>
          </TooltipContent>
        </Tooltip>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              onClick={() => stopMutation.mutate()}
              disabled={stopMutation.isPending}
              className="flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-300 transition-colors disabled:opacity-50 dark:text-zinc-500 dark:hover:text-zinc-300 light:text-zinc-400 light:hover:text-zinc-600"
            >
              <Square className="w-3 h-3" />
            </button>
          </TooltipTrigger>
          <TooltipContent>
            <p>Stop Trading</p>
          </TooltipContent>
        </Tooltip>
      )}

      {/* Theme Toggle */}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="flex items-center gap-1 text-xs text-zinc-700 hover:text-zinc-300 transition-colors dark:text-zinc-700 dark:hover:text-zinc-300 light:text-zinc-400 light:hover:text-zinc-600"
          >
            {theme === "dark" ? <Sun className="w-3 h-3" /> : <Moon className="w-3 h-3" />}
          </button>
        </TooltipTrigger>
        <TooltipContent>
          <p>{theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}</p>
        </TooltipContent>
      </Tooltip>

      {/* Error Logs */}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            onClick={() => setShowErrorLog(true)}
            className="flex items-center gap-1 text-xs text-zinc-700 hover:text-zinc-300 transition-colors dark:text-zinc-700 dark:hover:text-zinc-300 light:text-zinc-400 light:hover:text-zinc-600"
          >
            <FileText className="w-3 h-3" />
          </button>
        </TooltipTrigger>
        <TooltipContent>
          <p>View Error Logs</p>
        </TooltipContent>
      </Tooltip>

      {/* Emergency Stop */}
      <AlertDialog>
        <Tooltip>
          <TooltipTrigger asChild>
            <AlertDialogTrigger asChild>
              <button
                disabled={emergencyStopMutation.isPending}
                className="flex items-center gap-1 text-xs transition-colors disabled:opacity-50"
                style={{ color: '#DC143C' }}
              >
                <AlertTriangle className="w-3 h-3" />
              </button>
            </AlertDialogTrigger>
          </TooltipTrigger>
          <TooltipContent>
            <p>Emergency Stop - Close All Positions</p>
          </TooltipContent>
        </Tooltip>
        <AlertDialogContent className="bg-zinc-900 border-zinc-800 mx-4">
          <AlertDialogHeader>
            <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
            <AlertDialogDescription>
              This will immediately close all open positions at market price and
              disable trading. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => emergencyStopMutation.mutate()}
              className="bg-red-600 text-white hover:bg-red-700"
            >
              Execute Emergency Stop
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ErrorLogDialog open={showErrorLog} onOpenChange={setShowErrorLog} />
    </div>
  );
}

function AppContent() {
  // Set up global error handler to report client errors to backend
  useGlobalErrorHandler();

  return (
    <div className="min-h-screen bg-background text-foreground overflow-hidden">
      {/* Header blur backdrop */}
      <div className="fixed top-0 left-0 right-0 h-32 bg-gradient-to-b from-background via-background/95 to-transparent backdrop-blur-md z-30 pointer-events-none" />

      <FloatingNav />
      <CompactTradingControls />

      <main className="pt-40 pb-32 px-4 sm:px-8 max-w-7xl mx-auto relative z-10">
        <Router />
      </main>

      <LiveLiquidations />
      <PositionNotifications />
    </div>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider defaultTheme="dark">
        <TooltipProvider>
          <AppContent />
          <Toaster />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
