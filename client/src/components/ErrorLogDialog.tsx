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
        return <AlertCircle className="w-4 h-4 text-red-500" />;
      case "WARNING":
        return <AlertTriangle className="w-4 h-4 text-yellow-500" />;
      case "INFO":
        return <Info className="w-4 h-4 text-blue-500" />;
      default:
        return null;
    }
  };

  const getLevelColor = (level: string) => {
    switch (level) {
      case "ERROR":
        return "bg-red-500/10 text-red-500 border-red-500/20";
      case "WARNING":
        return "bg-yellow-500/10 text-yellow-500 border-yellow-500/20";
      case "INFO":
        return "bg-blue-500/10 text-blue-500 border-blue-500/20";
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
      <DialogContent className="max-w-4xl max-h-[80vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Error Logs</DialogTitle>
          <DialogDescription>
            View and monitor trading system errors, warnings, and info messages
          </DialogDescription>
        </DialogHeader>

        {/* Stats */}
        <div className="grid grid-cols-4 gap-2 mb-4">
          <div className="bg-zinc-900 dark:bg-zinc-900 light:bg-zinc-50 rounded-lg p-3 border border-zinc-800 dark:border-zinc-800 light:border-zinc-400">
            <div className="text-xs text-zinc-400 dark:text-zinc-400 light:text-zinc-600">Total</div>
            <div className="text-xl font-semibold">{data?.counts.total || 0}</div>
          </div>
          <div className="bg-red-500/10 rounded-lg p-3 border border-red-500/20">
            <div className="text-xs text-red-400">Errors</div>
            <div className="text-xl font-semibold text-red-500">{data?.counts.errors || 0}</div>
          </div>
          <div className="bg-yellow-500/10 rounded-lg p-3 border border-yellow-500/20">
            <div className="text-xs text-yellow-400">Warnings</div>
            <div className="text-xl font-semibold text-yellow-500">{data?.counts.warnings || 0}</div>
          </div>
          <div className="bg-blue-500/10 rounded-lg p-3 border border-blue-500/20">
            <div className="text-xs text-blue-400">Info</div>
            <div className="text-xl font-semibold text-blue-500">{data?.counts.info || 0}</div>
          </div>
        </div>

        {/* Filter Tabs */}
        <Tabs value={selectedLevel} onValueChange={(v) => setSelectedLevel(v as any)} className="w-full">
          <div className="flex justify-between items-center mb-3">
            <TabsList className="grid w-[400px] grid-cols-4">
              <TabsTrigger value="all">All</TabsTrigger>
              <TabsTrigger value="ERROR">Errors</TabsTrigger>
              <TabsTrigger value="WARNING">Warnings</TabsTrigger>
              <TabsTrigger value="INFO">Info</TabsTrigger>
            </TabsList>

            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => refetch()}
                disabled={isLoading}
              >
                <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? "animate-spin" : ""}`} />
                Refresh
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => clearLogsMutation.mutate()}
                disabled={clearLogsMutation.isPending}
              >
                <Trash2 className="w-4 h-4 mr-2" />
                Clear All
              </Button>
            </div>
          </div>

          {/* Log List */}
          <TabsContent value={selectedLevel} className="m-0">
            <ScrollArea className="h-[400px] rounded-md border border-zinc-800 dark:border-zinc-800 light:border-zinc-400 bg-zinc-950 dark:bg-zinc-950 light:bg-white">
              <div className="p-4 space-y-2">
                {filteredLogs.length === 0 ? (
                  <div className="text-center text-zinc-500 dark:text-zinc-500 light:text-zinc-600 py-8">
                    No logs found
                  </div>
                ) : (
                  filteredLogs.map((log) => (
                    <div
                      key={log.id}
                      className="bg-zinc-900 dark:bg-zinc-900 light:bg-zinc-50 rounded-lg p-3 border border-zinc-800 dark:border-zinc-800 light:border-zinc-400 hover:border-zinc-700 dark:hover:border-zinc-700 light:hover:border-zinc-300 transition-colors"
                    >
                      <div className="flex items-start gap-3">
                        {getLevelIcon(log.level)}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <Badge variant="outline" className={getLevelColor(log.level)}>
                              {log.level}
                            </Badge>
                            <Badge variant="outline" className="text-zinc-400">
                              {log.category}
                            </Badge>
                            {log.symbol && (
                              <Badge variant="outline" className="text-zinc-400">
                                {log.symbol}
                              </Badge>
                            )}
                            <span className="text-xs text-zinc-500 dark:text-zinc-500 light:text-zinc-600 ml-auto">
                              {formatTimestamp(log.timestamp)}
                            </span>
                          </div>
                          <div className="text-sm font-medium text-zinc-200 dark:text-zinc-200 light:text-zinc-900 mb-1">
                            {log.message}
                          </div>
                          {log.details && (
                            <div className="text-xs text-zinc-400 dark:text-zinc-400 light:text-zinc-600 font-mono bg-zinc-950 dark:bg-zinc-950 light:bg-white rounded p-2 mt-2 overflow-x-auto border dark:border-zinc-800 light:border-zinc-400">
                              {log.details}
                            </div>
                          )}
                          {log.positionId && (
                            <div className="text-xs text-zinc-500 dark:text-zinc-500 light:text-zinc-600 mt-1">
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
