import { useState } from "react";
import { Switch, Route, Link, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider, Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/lib/theme-provider";
import { CredentialProvider, useCredentialContext } from "@/lib/credential-context";
import { AuthProvider, useAuth } from "@/lib/auth-context";
import Home from "@/pages/Home";
import Stats from "@/pages/Stats";
import Performance from "@/pages/Performance";
import Settings from "@/pages/Settings";
import Login from "@/pages/Login";
import NotFound from "@/pages/not-found";
import { LiveLiquidations } from "@/components/LiveLiquidations";
import { PositionNotifications } from "@/components/PositionNotifications";
import { AIChatbot } from "@/components/AIChatbot";
import { cn } from "@/lib/utils";
import { Play, Square, Bell, Sun, Moon, ChevronDown, LogOut } from "lucide-react";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ErrorLogDialog } from "@/components/ErrorLogDialog";

const navItems = [
  { path: "/", label: "Trades" },
  { path: "/stats", label: "Stats" },
  { path: "/performance", label: "Performance" },
  { path: "/settings", label: "Settings" },
];

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/stats" component={Stats} />
      <Route path="/performance" component={Performance} />
      <Route path="/settings" component={Settings} />
      <Route component={NotFound} />
    </Switch>
  );
}

function FloatingNav() {
  const [location] = useLocation();
  const { credentials, selectedCredential, setSelectedCredentialId } = useCredentialContext();

  return (
    <nav className="fixed top-4 sm:top-8 left-1/2 -translate-x-1/2 z-50 flex items-center gap-4 sm:gap-12 px-4">
      {/* Logo */}
      <img src="/favicon.png" alt="Whiterok AI" className="w-6 h-6 sm:w-8 sm:h-8" />

      {navItems.map((item, index) => {
        const isActive = location === item.path;

        return (
          <Link key={item.path} href={item.path}>
            <button
              className={cn(
                "text-xs sm:text-sm font-light tracking-wide transition-all duration-300 whitespace-nowrap",
                isActive
                  ? "text-foreground scale-105"
                  : "text-zinc-500 hover:text-zinc-300 dark:text-zinc-500 dark:hover:text-zinc-300"
              )}
            >
              {item.label}
            </button>
          </Link>
        );
      })}

      {/* Account Selector */}
      {credentials.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className="flex items-center gap-1 text-xs sm:text-sm font-light tracking-wide text-zinc-500 hover:text-zinc-300 transition-all duration-300 whitespace-nowrap dark:text-zinc-500 dark:hover:text-zinc-300 hover:scale-110"
            >
              Account
              <ChevronDown className="w-3 h-3 transition-transform duration-300 group-hover:rotate-180" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" className="bg-zinc-900 border-zinc-800 text-zinc-100 light:bg-white light:border-zinc-300 light:text-black">
            {credentials.map((cred) => (
              <DropdownMenuItem
                key={cred.id}
                onClick={() => setSelectedCredentialId(cred.id)}
                className={cn(
                  "cursor-pointer light:text-black",
                  cred.id === selectedCredential?.id && "bg-zinc-800 light:bg-zinc-200"
                )}
              >
                {cred.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </nav>
  );
}

interface EngineStatus {
  credentialId: string;
  credentialName: string;
  isRunning: boolean;
  tradingEnabled: boolean;
  engineStatus: {
    isRunning: boolean;
    tradingEnabled: boolean;
    openPositions: number;
    totalCapitalDeployed: number;
  };
}

function CompactTradingControls() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { theme, setTheme } = useTheme();
  const [showErrorLog, setShowErrorLog] = useState(false);
  const { selectedCredentialId, selectedCredential } = useCredentialContext();
  const { logout } = useAuth();

  const { data: engineStatuses = [] } = useQuery<EngineStatus[]>({
    queryKey: ["trading-status"],
    queryFn: async () => {
      const res = await fetch("/api/trading/status");
      if (!res.ok) throw new Error("Failed to fetch trading status");
      return res.json();
    },
    refetchInterval: 20000,
  });

  // Check for errors
  const { data: errorData } = useQuery<{ logs: any[]; counts: { total: number; errors: number; warnings: number; info: number } }>({
    queryKey: ["error-logs-status"],
    queryFn: async () => {
      const res = await fetch(`/api/trading/error-logs`);
      if (!res.ok) throw new Error("Failed to fetch error logs");
      return res.json();
    },
    refetchInterval: 30000, // Check every 30 seconds
  });

  const hasErrors = (errorData?.counts?.errors ?? 0) > 0;

  // Find the status for the currently selected credential
  const selectedEngineStatus = engineStatuses.find(
    (status) => status.credentialId === selectedCredentialId
  );

  const startMutation = useMutation({
    mutationFn: async () => {
      if (!selectedCredentialId) throw new Error("No credential selected");
      const res = await fetch(`/api/trading/${selectedCredentialId}/start`, { method: "POST" });
      if (!res.ok) throw new Error("Failed to start trading");
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: "Trading Started",
        description: `Trading engine started for ${selectedCredential?.name}`,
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
      if (!selectedCredentialId) throw new Error("No credential selected");
      const res = await fetch(`/api/trading/${selectedCredentialId}/stop`, { method: "POST" });
      if (!res.ok) throw new Error("Failed to stop trading");
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: "Trading Stopped",
        description: `Trading engine stopped for ${selectedCredential?.name}`,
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

  // Check if the selected credential's engine is running
  const isActive = selectedEngineStatus?.isRunning && selectedEngineStatus?.tradingEnabled;

  return (
    <div className="fixed top-14 sm:top-20 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 sm:gap-3 px-4">
      {/* Credential Name */}
      {selectedCredential && (
        <span className="text-[10px] sm:text-xs text-zinc-500 dark:text-zinc-500 light:text-zinc-400 tracking-wide font-light">
          {selectedCredential.name}
        </span>
      )}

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
            className="p-0 border-0 bg-transparent hover:bg-transparent focus:bg-transparent active:bg-transparent"
          >
            <Bell
              className={hasErrors
                ? "w-4 h-4 text-red-500 hover:text-red-400 transition-colors"
                : "w-4 h-4 text-zinc-900 dark:text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 transition-colors"
              }
              fill="none"
              strokeWidth={2}
            />
          </button>
        </TooltipTrigger>
        <TooltipContent>
          <p>View Error Logs{hasErrors ? " (Errors detected)" : ""}</p>
        </TooltipContent>
      </Tooltip>

      {/* Logout */}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            onClick={logout}
            className="flex items-center gap-1 text-xs text-zinc-700 hover:text-zinc-300 transition-colors dark:text-zinc-700 dark:hover:text-zinc-300 light:text-zinc-400 light:hover:text-zinc-600"
          >
            <LogOut className="w-3 h-3" />
          </button>
        </TooltipTrigger>
        <TooltipContent>
          <p>Lock App</p>
        </TooltipContent>
      </Tooltip>

      <ErrorLogDialog open={showErrorLog} onOpenChange={setShowErrorLog} />
    </div>
  );
}

function AppContent() {
  // Set up global error handler to report client errors to backend
  useGlobalErrorHandler();
  const { isAuthenticated } = useAuth();

  // Show login page if not authenticated
  if (!isAuthenticated) {
    return <Login />;
  }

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
      <AIChatbot />
    </div>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider defaultTheme="dark">
        <AuthProvider>
          <CredentialProvider>
            <TooltipProvider>
              <AppContent />
              <Toaster />
            </TooltipProvider>
          </CredentialProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
