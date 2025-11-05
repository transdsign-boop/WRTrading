import { Switch, Route, Link, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/lib/theme-provider";
import { ThemeToggle } from "@/components/ThemeToggle";
import { BottomNav } from "@/components/BottomNav";
import { ConnectionStatus } from "@/components/ConnectionStatus";
import Dashboard from "@/pages/Dashboard";
import Settings from "@/pages/Settings";
import Trading from "@/pages/Trading";
import NotFound from "@/pages/not-found";
import { useLiquidations } from "@/hooks/use-liquidations";
import { Home, Activity, Settings as SettingsIcon, BarChart3 } from "lucide-react";
import { cn } from "@/lib/utils";

const navItems = [
  { path: "/", icon: Home, label: "Dashboard" },
  { path: "/trades", icon: Activity, label: "Trades" },
  { path: "/analytics", icon: BarChart3, label: "Analytics" },
  { path: "/settings", icon: SettingsIcon, label: "Settings" },
];

function Router() {
  return (
    <Switch>
      <Route path="/" component={Dashboard} />
      <Route path="/settings" component={Settings} />
      <Route path="/trades" component={Trading} />
      <Route path="/analytics" component={() => (
        <div className="text-center py-12">
          <h2 className="text-2xl font-semibold mb-2">Analytics</h2>
          <p className="text-muted-foreground">Performance analytics coming soon</p>
        </div>
      )} />
      <Route component={NotFound} />
    </Switch>
  );
}

function DesktopNav() {
  const [location] = useLocation();

  return (
    <nav className="hidden md:flex items-center gap-1">
      {navItems.map((item) => {
        const isActive = location === item.path;
        const Icon = item.icon;

        return (
          <Link key={item.path} href={item.path}>
            <button
              className={cn(
                "flex items-center gap-2 px-4 py-2 rounded-lg transition-colors text-sm font-medium",
                isActive
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent"
              )}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </button>
          </Link>
        );
      })}
    </nav>
  );
}

function AppContent() {
  const { isConnected } = useLiquidations();

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-40 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
        <div className="container flex h-14 items-center justify-between px-4">
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-semibold">Aster Trade Pro</h1>
            <div className="hidden md:block">
              <ConnectionStatus isConnected={isConnected} />
            </div>
          </div>
          <ThemeToggle />
        </div>
      </header>

      <main className="container px-4 py-6 pb-20 md:pb-6">
        <Router />
      </main>

      <BottomNav />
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
