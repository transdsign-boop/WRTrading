import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Play, Square, RefreshCw, FileText } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { ErrorLogDialog } from "@/components/ErrorLogDialog";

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

export function TradingControls() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [showErrorLog, setShowErrorLog] = useState(false);

  const { data: status, isLoading } = useQuery<TradingStatus>({
    queryKey: ["trading-status"],
    queryFn: async () => {
      const res = await fetch("/api/trading/status");
      if (!res.ok) throw new Error("Failed to fetch trading status");
      return res.json();
    },
    refetchInterval: 15000, // Refresh every 15 seconds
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

  if (isLoading) {
    return (
      <div className="flex items-center gap-2">
        <RefreshCw className="h-4 w-4 animate-spin" />
        <span className="text-sm text-muted-foreground">Loading...</span>
      </div>
    );
  }

  const isActive = status?.isRunning && status?.tradingEnabled;

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Badge variant={isActive ? "default" : "secondary"} className="font-mono">
        {isActive ? "ACTIVE" : "INACTIVE"}
      </Badge>

      {status && status.openPositions > 0 && (
        <Badge variant="outline" className="font-mono">
          {status.openPositions} Open Position{status.openPositions !== 1 ? "s" : ""}
        </Badge>
      )}

      {!isActive ? (
        <Button
          size="sm"
          onClick={() => startMutation.mutate()}
          disabled={startMutation.isPending}
        >
          <Play className="h-4 w-4 mr-2" />
          Start Trading
        </Button>
      ) : (
        <Button
          size="sm"
          variant="outline"
          onClick={() => stopMutation.mutate()}
          disabled={stopMutation.isPending}
        >
          <Square className="h-4 w-4 mr-2" />
          Stop Trading
        </Button>
      )}

      <Button
        size="sm"
        variant="outline"
        onClick={() => setShowErrorLog(true)}
      >
        <FileText className="h-4 w-4 mr-2" />
        Error Logs
      </Button>

      <ErrorLogDialog open={showErrorLog} onOpenChange={setShowErrorLog} />
    </div>
  );
}
