import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Play, Square, AlertTriangle, RefreshCw, FileText } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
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
    refetchInterval: 5000, // Refresh every 5 seconds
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

      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button
            size="sm"
            variant="destructive"
            disabled={emergencyStopMutation.isPending}
          >
            <AlertTriangle className="h-4 w-4 mr-2" />
            Emergency Stop
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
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
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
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
