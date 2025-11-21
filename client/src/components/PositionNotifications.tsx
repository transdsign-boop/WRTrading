import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { X, TrendingUp, TrendingDown } from "lucide-react";
import { useCredentialContext } from "@/lib/credential-context";

interface Position {
  id: string;
  symbol: string;
  side: string;
  entryPrice: string;
  currentPrice: string;
  currentSize: string;
  unrealizedPnl: string;
  leverage: number;
  status: string;
  createdAt: string;
  closedAt?: string;
}

interface Trade {
  id: string;
  positionId: string | null;
  tradeType: string;
  side: string;
  symbol: string;
  price: string;
  size: string;
  costUsd: string;
  leverage: number | null;
  executedAt: string;
  pnl?: string;
}

interface PositionEvent {
  id: string;
  position: Position;
  eventType: "OPENED" | "CLOSED";
  timestamp: Date;
}

export function PositionNotifications() {
  const { selectedCredentialId } = useCredentialContext();
  const [visibleEvents, setVisibleEvents] = useState<PositionEvent[]>([]);
  const [fadingOut, setFadingOut] = useState<Set<string>>(new Set());
  const [selectedPosition, setSelectedPosition] = useState<Position | null>(null);
  const [lastCheckTime, setLastCheckTime] = useState<Date>(new Date());

  // Fetch recent positions to detect opens/closes
  const { data: positions = [] } = useQuery<Position[]>({
    queryKey: ["all-positions", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/positions?credentialId=${selectedCredentialId}`
        : "/api/trading/positions";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch positions");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 15000,
  });

  // Detect new position events
  useEffect(() => {
    const now = new Date();
    const recentEvents: PositionEvent[] = [];

    positions.forEach((pos) => {
      const createdAt = new Date(pos.createdAt);
      const closedAt = pos.closedAt ? new Date(pos.closedAt) : null;

      // Check if position was opened recently (within last 10 seconds)
      if (createdAt > lastCheckTime && pos.status === "OPEN") {
        recentEvents.push({
          id: `open-${pos.id}`,
          position: pos,
          eventType: "OPENED",
          timestamp: createdAt,
        });
      }

      // Check if position was closed recently
      if (closedAt && closedAt > lastCheckTime && pos.status === "CLOSED") {
        recentEvents.push({
          id: `close-${pos.id}`,
          position: pos,
          eventType: "CLOSED",
          timestamp: closedAt,
        });
      }
    });

    if (recentEvents.length > 0) {
      setVisibleEvents((prev) => [...recentEvents, ...prev]);
    }

    setLastCheckTime(now);
  }, [positions]);

  // Dismiss function
  const dismissEvent = (eventId: string) => {
    setFadingOut((prev) => new Set(prev).add(eventId));
    setTimeout(() => {
      setVisibleEvents((prev) => prev.filter((e) => e.id !== eventId));
      setFadingOut((prev) => {
        const newSet = new Set(prev);
        newSet.delete(eventId);
        return newSet;
      });
    }, 500);
  };

  // Auto-dismiss after 3 seconds
  useEffect(() => {
    const timers: NodeJS.Timeout[] = [];
    visibleEvents.forEach((event) => {
      if (!fadingOut.has(event.id)) {
        const timer = setTimeout(() => {
          dismissEvent(event.id);
        }, 3000);
        timers.push(timer);
      }
    });
    return () => timers.forEach(timer => clearTimeout(timer));
  }, [visibleEvents, fadingOut]);

  return (
    <>
      {/* Floating Cards - Centered at Top */}
      <div className="fixed top-24 left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-3 pointer-events-none">
        {visibleEvents.map((event, index) => {
          const isFadingOut = fadingOut.has(event.id);
          const isOpen = event.eventType === "OPENED";
          const pnl = event.position.unrealizedPnl ? parseFloat(event.position.unrealizedPnl) : 0;
          const isProfit = pnl >= 0;

          return (
            <div
              key={event.id}
              onClick={() => setSelectedPosition(event.position)}
              className={`pointer-events-auto cursor-pointer relative ${
                isFadingOut ? "animate-fade-out-top" : "animate-fade-in-top"
              }`}
              style={{
                animationDelay: isFadingOut ? "0s" : `${index * 0.1}s`,
              }}
            >
              <div className={`flex items-center gap-4 px-6 py-3 bg-zinc-900/80 backdrop-blur-sm rounded-lg w-[90vw] max-w-[320px] sm:w-80 border ${
                isOpen
                  ? "border-lime-400/30"
                  : isProfit
                    ? "border-lime-400/30"
                    : "border-red-500/30"
              }`}>
                {/* Icon */}
                <div className={`${isOpen ? "text-lime-400" : isProfit ? "text-lime-400" : "text-red-500"}`}>
                  {isOpen ? (
                    <TrendingUp className="w-5 h-5" />
                  ) : (
                    <TrendingDown className="w-5 h-5" />
                  )}
                </div>

                {/* Asset & Side */}
                <div className="flex-1">
                  <div className="text-sm font-light text-white">
                    {event.position.symbol.replace("USDT", "")}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-zinc-500">
                    <span className={event.position.side === "LONG" ? "text-lime-400" : "text-red-500"}>
                      {event.position.side}
                    </span>
                    <span>·</span>
                    <span>{event.position.leverage}x</span>
                  </div>
                </div>

                {/* PnL or Entry Price */}
                <div className="text-right">
                  {isOpen ? (
                    <>
                      <div className="text-xs text-zinc-500">Entry</div>
                      <div className="text-sm font-light text-white">
                        ${parseFloat(event.position.entryPrice).toFixed(4)}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-xs text-zinc-500">P&L</div>
                      <div className={`text-sm font-light ${isProfit ? "text-lime-400" : "text-red-500"}`}>
                        {isProfit ? "+" : ""}${pnl.toFixed(2)}
                      </div>
                    </>
                  )}
                </div>

                {/* Status Badge */}
                <div className={`text-[10px] px-2 py-1 rounded ${
                  isOpen
                    ? "bg-lime-500/10 text-lime-400"
                    : "bg-zinc-800 text-zinc-500"
                }`}>
                  {isOpen ? "OPEN" : "CLOSED"}
                </div>

                {/* Close Button */}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    dismissEvent(event.id);
                  }}
                  className="ml-2 text-zinc-500 hover:text-white transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Trade History Modal */}
      {selectedPosition && (
        <TradeHistoryModal
          position={selectedPosition}
          onClose={() => setSelectedPosition(null)}
        />
      )}

      <style>{`
        @keyframes fadeInTop {
          from {
            opacity: 0;
            transform: translateY(-20px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }

        @keyframes fadeOutTop {
          from {
            opacity: 1;
            transform: translateY(0);
          }
          to {
            opacity: 0;
            transform: translateY(-20px);
          }
        }

        .animate-fade-in-top {
          animation: fadeInTop 0.5s ease-out both;
        }

        .animate-fade-out-top {
          animation: fadeOutTop 0.5s ease-out both;
        }
      `}</style>
    </>
  );
}

function TradeHistoryModal({ position, onClose }: { position: Position; onClose: () => void }) {
  const { data: trades = [], isLoading } = useQuery<Trade[]>({
    queryKey: ["position-trades", position.id],
    queryFn: async () => {
      const res = await fetch(`/api/trading/trades?positionId=${position.id}`);
      if (!res.ok) throw new Error("Failed to fetch trades");
      return res.json();
    },
  });

  const entryTrades = trades.filter(t => t.tradeType === "ENTRY" || t.tradeType === "DCA");
  const exitTrades = trades.filter(t => t.tradeType === "EXIT" || t.tradeType === "TP" || t.tradeType === "SL");
  const totalCost = entryTrades.reduce((sum, t) => sum + parseFloat(t.costUsd || "0"), 0);
  const totalRevenue = exitTrades.reduce((sum, t) => sum + parseFloat(t.costUsd || "0"), 0);
  // Use the position's unrealizedPnl for actual PnL (properly calculated with leverage)
  const totalPnl = parseFloat(position.unrealizedPnl || "0");
  const isProfit = totalPnl >= 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-8 bg-black/80 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl w-full max-w-4xl max-h-[80vh] overflow-hidden" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-zinc-800">
          <div className="flex items-center gap-4">
            <h2 className="text-xl font-light tracking-wide">
              {position.symbol.replace("USDT", "")}
            </h2>
            <div className={`text-xs px-3 py-1 rounded-full ${
              position.side === "LONG"
                ? "bg-lime-500/10 text-lime-400"
                : "bg-red-500/10 text-red-500"
            }`}>
              {position.side}
            </div>
            <div className="text-xs text-zinc-500">
              {position.leverage}x leverage
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-zinc-500 hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Summary */}
        <div className="p-6 border-b border-zinc-800/50 bg-zinc-900/50">
          <div className="grid grid-cols-4 gap-4 text-center">
            <div>
              <div className="text-xs text-zinc-500 mb-1">Entry Price</div>
              <div className="text-sm font-light text-white">
                ${parseFloat(position.entryPrice).toFixed(4)}
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-500 mb-1">Size</div>
              <div className="text-sm font-light text-white">
                {parseFloat(position.currentSize).toFixed(4)}
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-500 mb-1">Status</div>
              <div className={`text-sm font-light ${
                position.status === "OPEN" ? "text-lime-400" : "text-zinc-500"
              }`}>
                {position.status}
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-500 mb-1">P&L</div>
              <div className={`text-lg font-light ${isProfit ? "text-lime-400" : "text-red-500"}`}>
                {isProfit ? "+" : ""}${totalPnl.toFixed(2)}
              </div>
            </div>
          </div>
        </div>

        {/* Trade History */}
        <div className="overflow-y-auto max-h-[calc(80vh-260px)] p-6">
          <h3 className="text-sm font-light text-zinc-500 uppercase tracking-wide mb-4">
            Trade History ({trades.length})
          </h3>

          {isLoading && (
            <div className="text-center py-12 text-zinc-600">
              Loading trades...
            </div>
          )}

          {!isLoading && trades.length === 0 && (
            <div className="text-center py-12 text-zinc-600">
              No trades found
            </div>
          )}

          <div className="space-y-3">
            {trades.map((trade) => {
              const isEntry = trade.tradeType === "ENTRY" || trade.tradeType === "DCA";
              return (
                <div
                  key={trade.id}
                  className="flex items-center justify-between py-3 px-4 bg-zinc-900/50 rounded-lg border border-zinc-800/30"
                >
                  <div className="flex items-center gap-4">
                    <div className={`text-xs px-2 py-1 rounded ${
                      isEntry
                        ? "bg-blue-500/10 text-blue-400"
                        : "bg-purple-500/10 text-purple-400"
                    }`}>
                      {trade.tradeType}
                    </div>
                    <div className="text-sm text-zinc-400">
                      {parseFloat(trade.size).toFixed(4)} @ ${parseFloat(trade.price).toFixed(4)}
                    </div>
                  </div>

                  <div className="flex items-center gap-6 text-xs text-zinc-500">
                    <span className="text-sm text-white">${parseFloat(trade.costUsd).toFixed(2)}</span>
                    <span className="w-32 text-right">
                      {new Date(trade.executedAt).toLocaleString()}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
