import { Switch, Route } from "wouter";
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
import NotFound from "@/pages/not-found";
import { useState } from "react";

function Router() {
  return (
    <Switch>
      <Route path="/" component={Dashboard} />
      <Route path="/settings" component={Settings} />
      <Route path="/trades" component={() => (
        <div className="text-center py-12">
          <h2 className="text-2xl font-semibold mb-2">Trades</h2>
          <p className="text-muted-foreground">Detailed trade history coming soon</p>
        </div>
      )} />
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

function App() {
  const [isConnected] = useState(false);

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider defaultTheme="dark">
        <TooltipProvider>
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
          <Toaster />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
