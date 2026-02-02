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
import Settings from "@/pages/Settings";
import Login from "@/pages/Login";
import NotFound from "@/pages/not-found";
import { cn } from "@/lib/utils";
import { Play, Square, Sun, Moon, ChevronDown, LogOut } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useTheme } from "@/lib/theme-provider";
import { useGlobalErrorHandler } from "@/hooks/use-global-error-handler";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const navItems = [
  { path: "/", label: "Dashboard" },
  { path: "/settings", label: "Settings" },
];

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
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
      <img src="/favicon.png" alt="HyroTrader Bot" className="w-6 h-6 sm:w-8 sm:h-8" />
      <span className="text-[10px] font-mono font-bold text-amber-500 tracking-wider hidden sm:inline">HYRO</span>

      {navItems.map((item) => {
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
            <button className="flex items-center gap-1 text-xs sm:text-sm font-light tracking-wide text-zinc-500 hover:text-zinc-300 transition-all duration-300 whitespace-nowrap">
              Account
              <ChevronDown className="w-3 h-3" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" className="bg-zinc-900 border-zinc-800 text-zinc-100">
            {credentials.map((cred) => (
              <DropdownMenuItem
                key={cred.id}
                onClick={() => setSelectedCredentialId(cred.id)}
                className={cn(
                  "cursor-pointer",
                  cred.id === selectedCredential?.id && "bg-zinc-800"
                )}
              >
                {cred.name}
                {cred.demo && <span className="ml-2 text-[10px] text-amber-500">DEMO</span>}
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
      toast({ title: "Trading Started", description: `Engine started for ${selectedCredential?.name}` });
      queryClient.invalidateQueries({ queryKey: ["trading-status"] });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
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
      toast({ title: "Trading Stopped", description: `Engine stopped for ${selectedCredential?.name}` });
      queryClient.invalidateQueries({ queryKey: ["trading-status"] });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const isActive = selectedEngineStatus?.isRunning && selectedEngineStatus?.tradingEnabled;

  return (
    <div className="fixed top-14 sm:top-20 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 sm:gap-3 px-4">
      {selectedCredential && (
        <span className="text-[10px] sm:text-xs text-zinc-500 tracking-wide font-light">
          {selectedCredential.name}
        </span>
      )}

      <div className="flex items-center gap-1 sm:gap-2">
        <div className={`w-3 h-1.5 rounded-sm transition-colors ${isActive ? "bg-lime-400 animate-pulse" : "bg-zinc-700"}`} />
        <span className="text-[10px] sm:text-xs text-zinc-600 tracking-wide">
          {isActive ? "ACTIVE" : "INACTIVE"}
        </span>
      </div>

      {!isActive ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              onClick={() => startMutation.mutate()}
              disabled={startMutation.isPending}
              className="flex items-center gap-1 text-xs text-zinc-500 hover:text-lime-400 transition-colors disabled:opacity-50"
            >
              <Play className="w-3 h-3" />
            </button>
          </TooltipTrigger>
          <TooltipContent><p>Start Trading</p></TooltipContent>
        </Tooltip>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              onClick={() => stopMutation.mutate()}
              disabled={stopMutation.isPending}
              className="flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-300 transition-colors disabled:opacity-50"
            >
              <Square className="w-3 h-3" />
            </button>
          </TooltipTrigger>
          <TooltipContent><p>Stop Trading</p></TooltipContent>
        </Tooltip>
      )}

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="flex items-center gap-1 text-xs text-zinc-700 hover:text-zinc-300 transition-colors"
          >
            {theme === "dark" ? <Sun className="w-3 h-3" /> : <Moon className="w-3 h-3" />}
          </button>
        </TooltipTrigger>
        <TooltipContent><p>{theme === "dark" ? "Light Mode" : "Dark Mode"}</p></TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            onClick={logout}
            className="flex items-center gap-1 text-xs text-zinc-700 hover:text-zinc-300 transition-colors"
          >
            <LogOut className="w-3 h-3" />
          </button>
        </TooltipTrigger>
        <TooltipContent><p>Lock App</p></TooltipContent>
      </Tooltip>
    </div>
  );
}

function AppContent() {
  useGlobalErrorHandler();
  const { isAuthenticated } = useAuth();

  if (!isAuthenticated) {
    return <Login />;
  }

  return (
    <div className="min-h-screen bg-background text-foreground overflow-hidden">
      <div className="fixed top-0 left-0 right-0 h-32 bg-gradient-to-b from-background via-background/95 to-transparent backdrop-blur-md z-30 pointer-events-none" />
      <FloatingNav />
      <CompactTradingControls />
      <main className="pt-40 pb-32 px-4 sm:px-8 max-w-7xl mx-auto relative z-10">
        <Router />
      </main>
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
