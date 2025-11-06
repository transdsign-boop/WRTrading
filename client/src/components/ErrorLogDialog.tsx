import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AlertCircle, AlertTriangle, Info, Trash2, RefreshCw } from "lucide-react";

interface ErrorLog {
  id: string;
  timestamp: Date;
  level: "ERROR" | "WARNING" | "INFO";
  category: string;
  message: string;
  details?: string;
  symbol?: string;
  positionId?: string;
}

interface ErrorLogResponse {
  logs: ErrorLog[];
  counts: {
    errors: number;
    warnings: number;
    info: number;
    total: number;
  };
}

interface ErrorLogDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ErrorLogDialog({ open, onOpenChange }: ErrorLogDialogProps) {
  const [selectedLevel, setSelectedLevel] = useState<"all" | "ERROR" | "WARNING" | "INFO">("all");
  const queryClient = useQueryClient();

  // Fetch error logs
  const { data, isLoading, refetch } = useQuery<ErrorLogResponse>({
    queryKey: ["/api/trading/error-logs"],
    refetchInterval: 5000, // Refresh every 5 seconds when dialog is open
    enabled: open,
  });

  // Clear logs mutation
  const clearLogsMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/trading/error-logs/clear", {
        method: "POST",
      });
      if (!response.ok) throw new Error("Failed to clear logs");
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/trading/error-logs"] });
    },
  });

  const filteredLogs = selectedLevel === "all"
    ? data?.logs || []
    : data?.logs.filter(log => log.level === selectedLevel) || [];

  const getLevelIcon = (level: string) => {
    switch (level) {
      case "ERROR":
        return <AlertCircle className="w-4 h-4 text-red-500 dark:text-red-500 light:text-black error-log-icon" />;
      case "WARNING":
        return <AlertTriangle className="w-4 h-4 text-yellow-500 dark:text-yellow-500 light:text-black warning-log-icon" />;
      case "INFO":
        return <Info className="w-4 h-4 text-blue-500 dark:text-blue-500 light:text-black info-log-icon" />;
      default:
        return null;
    }
  };

  const getLevelColor = (level: string) => {
    switch (level) {
      case "ERROR":
        return "bg-red-500/10 dark:bg-red-500/10 light:bg-white text-red-500 dark:text-red-500 light:text-black border-red-500/20 dark:border-red-500/20 light:border-zinc-400 error-log-badge";
      case "WARNING":
        return "bg-yellow-500/10 dark:bg-yellow-500/10 light:bg-white text-yellow-500 dark:text-yellow-500 light:text-black border-yellow-500/20 dark:border-yellow-500/20 light:border-zinc-400 warning-log-badge";
      case "INFO":
        return "bg-blue-500/10 dark:bg-blue-500/10 light:bg-white text-blue-500 dark:text-blue-500 light:text-black border-blue-500/20 dark:border-blue-500/20 light:border-zinc-400 info-log-badge";
      default:
        return "";
    }
  };

  const formatTimestamp = (timestamp: Date | string) => {
    const date = new Date(timestamp);
    return date.toLocaleString();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl w-[95vw] max-h-[85vh] sm:max-h-[80vh] flex flex-col p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle className="text-lg sm:text-xl">Error Logs</DialogTitle>
          <DialogDescription className="text-xs sm:text-sm">
            View and monitor trading system errors, warnings, and info messages
          </DialogDescription>
        </DialogHeader>

        {/* Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
          <div className="bg-zinc-900 dark:bg-zinc-900 light:bg-zinc-50 rounded-lg p-2 sm:p-3 border border-zinc-800 dark:border-zinc-800 light:border-zinc-400">
            <div className="text-[10px] sm:text-xs text-zinc-400 dark:text-zinc-400 light:text-zinc-600">Total</div>
            <div className="text-lg sm:text-xl font-semibold dark:text-white light:text-zinc-950">{data?.counts.total || 0}</div>
          </div>
          <div className="bg-red-500/10 dark:bg-red-500/10 light:bg-white rounded-lg p-2 sm:p-3 border border-red-500/20 dark:border-red-500/20 light:border-zinc-400 error-log-card">
            <div className="text-[10px] sm:text-xs text-red-400 dark:text-red-400 light:text-zinc-600 error-log-label">Errors</div>
            <div className="text-lg sm:text-xl font-semibold text-red-500 dark:text-red-500 light:text-black error-log-count">{data?.counts.errors || 0}</div>
          </div>
          <div className="bg-yellow-500/10 dark:bg-yellow-500/10 light:bg-white rounded-lg p-2 sm:p-3 border border-yellow-500/20 dark:border-yellow-500/20 light:border-zinc-400 warning-log-card">
            <div className="text-[10px] sm:text-xs text-yellow-400 dark:text-yellow-400 light:text-zinc-600 warning-log-label">Warnings</div>
            <div className="text-lg sm:text-xl font-semibold text-yellow-500 dark:text-yellow-500 light:text-black warning-log-count">{data?.counts.warnings || 0}</div>
          </div>
          <div className="bg-blue-500/10 dark:bg-blue-500/10 light:bg-white rounded-lg p-2 sm:p-3 border border-blue-500/20 dark:border-blue-500/20 light:border-zinc-400 info-log-card">
            <div className="text-[10px] sm:text-xs text-blue-400 dark:text-blue-400 light:text-zinc-600 info-log-label">Info</div>
            <div className="text-lg sm:text-xl font-semibold text-blue-500 dark:text-blue-500 light:text-black info-log-count">{data?.counts.info || 0}</div>
          </div>
        </div>

        {/* Filter Tabs */}
        <Tabs value={selectedLevel} onValueChange={(v) => setSelectedLevel(v as any)} className="w-full">
          <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 mb-3">
            <TabsList className="grid w-full sm:w-[400px] grid-cols-4">
              <TabsTrigger value="all" className="text-xs sm:text-sm">All</TabsTrigger>
              <TabsTrigger value="ERROR" className="text-xs sm:text-sm">Errors</TabsTrigger>
              <TabsTrigger value="WARNING" className="text-xs sm:text-sm">Warnings</TabsTrigger>
              <TabsTrigger value="INFO" className="text-xs sm:text-sm">Info</TabsTrigger>
            </TabsList>

            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => refetch()}
                disabled={isLoading}
                className="flex-1 sm:flex-none text-xs"
              >
                <RefreshCw className={`w-3 h-3 sm:w-4 sm:h-4 sm:mr-2 ${isLoading ? "animate-spin" : ""}`} />
                <span className="hidden sm:inline">Refresh</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => clearLogsMutation.mutate()}
                disabled={clearLogsMutation.isPending}
                className="flex-1 sm:flex-none text-xs"
              >
                <Trash2 className="w-3 h-3 sm:w-4 sm:h-4 sm:mr-2" />
                <span className="hidden sm:inline">Clear All</span>
              </Button>
            </div>
          </div>

          {/* Log List */}
          <TabsContent value={selectedLevel} className="m-0">
            <ScrollArea className="h-[300px] sm:h-[400px] rounded-md border border-zinc-800 dark:border-zinc-800 light:border-zinc-400 bg-zinc-950 dark:bg-zinc-950 light:bg-white">
              <div className="p-2 sm:p-4 space-y-2">
                {filteredLogs.length === 0 ? (
                  <div className="text-center text-zinc-500 dark:text-zinc-500 light:text-zinc-600 py-8 text-xs sm:text-sm">
                    No logs found
                  </div>
                ) : (
                  filteredLogs.map((log) => (
                    <div
                      key={log.id}
                      className="bg-zinc-900 dark:bg-zinc-900 light:bg-zinc-50 rounded-lg p-2 sm:p-3 border border-zinc-800 dark:border-zinc-800 light:border-zinc-400 hover:border-zinc-700 dark:hover:border-zinc-700 light:hover:border-zinc-300 transition-colors"
                    >
                      <div className="flex items-start gap-2 sm:gap-3">
                        <div className="flex-shrink-0">{getLevelIcon(log.level)}</div>
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1 sm:gap-2 mb-1">
                            <Badge variant="outline" className={`${getLevelColor(log.level)} text-[10px] sm:text-xs`}>
                              {log.level}
                            </Badge>
                            <Badge variant="outline" className="text-zinc-400 dark:text-zinc-400 light:text-zinc-600 text-[10px] sm:text-xs log-category-badge">
                              {log.category}
                            </Badge>
                            {log.symbol && (
                              <Badge variant="outline" className="text-zinc-400 dark:text-zinc-400 light:text-zinc-600 text-[10px] sm:text-xs log-symbol-badge">
                                {log.symbol}
                              </Badge>
                            )}
                            <span className="text-[10px] sm:text-xs text-zinc-500 dark:text-zinc-500 light:text-zinc-600 ml-auto whitespace-nowrap">
                              {formatTimestamp(log.timestamp)}
                            </span>
                          </div>
                          <div className="text-xs sm:text-sm font-medium text-zinc-200 dark:text-zinc-200 light:text-zinc-900 mb-1 break-words">
                            {log.message}
                          </div>
                          {log.details && (
                            <div className="text-[10px] sm:text-xs text-zinc-400 dark:text-zinc-400 light:text-zinc-600 font-mono bg-zinc-950 dark:bg-zinc-950 light:bg-white rounded p-2 mt-2 overflow-x-auto border dark:border-zinc-800 light:border-zinc-400 break-all">
                              {log.details}
                            </div>
                          )}
                          {log.positionId && (
                            <div className="text-[10px] sm:text-xs text-zinc-500 dark:text-zinc-500 light:text-zinc-600 mt-1">
                              Position: {log.positionId}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </ScrollArea>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
