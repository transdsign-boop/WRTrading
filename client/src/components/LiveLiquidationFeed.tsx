import { useState, useEffect, useRef } from "react";
import { useWebSocket } from "@/hooks/use-websocket";
import { Zap, ArrowUp, ArrowDown } from "lucide-react";

interface LiquidationEvent {
  pair: string;
  side: string;
  amount: string;
  price: string;
  sizeUsd: string;
  percentile: number;
  isTrackedAsset: boolean;
  isActionable: boolean;
  source: string;
  timestamp: string;
}

const MAX_EVENTS = 50;

function formatUsd(value: string): string {
  const num = parseFloat(value);
  if (num >= 1_000_000) return `$${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `$${(num / 1_000).toFixed(1)}K`;
  return `$${num.toFixed(0)}`;
}

function timeAgo(timestamp: string): string {
  const diff = Date.now() - new Date(timestamp).getTime();
  if (diff < 1000) return "now";
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s`;
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)}m`;
  return `${Math.floor(diff / 3600_000)}h`;
}

export function LiveLiquidationFeed() {
  const [events, setEvents] = useState<LiquidationEvent[]>([]);
  const [isPaused, setIsPaused] = useState(false);
  const { isConnected, subscribe } = useWebSocket();
  const feedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsubscribe = subscribe("liquidation", (data: LiquidationEvent) => {
      if (!isPaused) {
        setEvents((prev) => [data, ...prev].slice(0, MAX_EVENTS));
      }
    });
    return unsubscribe;
  }, [subscribe, isPaused]);

  // Update relative timestamps every 5 seconds
  const [, setTick] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 5000);
    return () => clearInterval(interval);
  }, []);

  const trackedCount = events.filter((e) => e.isTrackedAsset).length;
  const actionableCount = events.filter((e) => e.isActionable).length;

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 overflow-hidden">
      <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Zap className="w-4 h-4 text-amber-400" />
          <h3 className="text-sm font-medium text-zinc-300">Live Liquidations</h3>
          <div className={`w-1.5 h-1.5 rounded-full ${isConnected ? "bg-emerald-400 animate-pulse" : "bg-red-400"}`} />
        </div>
        <div className="flex items-center gap-3 text-[10px] text-zinc-500">
          {actionableCount > 0 && (
            <span className="text-amber-400">{actionableCount} signal{actionableCount !== 1 ? "s" : ""}</span>
          )}
          <span>{events.length} events</span>
          <button
            onClick={() => setIsPaused(!isPaused)}
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono transition-colors ${
              isPaused
                ? "bg-amber-500/20 text-amber-400"
                : "bg-zinc-700/50 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            {isPaused ? "PAUSED" : "LIVE"}
          </button>
        </div>
      </div>

      <div
        ref={feedRef}
        className="max-h-64 overflow-y-auto divide-y divide-zinc-800/30"
      >
        {events.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-zinc-500">
            {isConnected ? "Waiting for liquidation events..." : "Connecting to liquidation stream..."}
          </div>
        ) : (
          events.map((event, i) => {
            const isLong = event.side === "long";
            const sizeNum = parseFloat(event.sizeUsd);
            const isLarge = sizeNum >= 100_000;

            return (
              <div
                key={`${event.pair}-${event.timestamp}-${i}`}
                className={`px-4 py-1.5 flex items-center gap-2 text-xs transition-colors ${
                  event.isActionable
                    ? "bg-amber-500/5 border-l-2 border-amber-500/50"
                    : event.isTrackedAsset
                    ? "bg-zinc-800/20 border-l-2 border-zinc-600/30"
                    : ""
                } ${isLarge ? "font-medium" : ""}`}
              >
                {/* Side indicator */}
                <div className={`flex-shrink-0 ${isLong ? "text-emerald-400" : "text-red-400"}`}>
                  {isLong ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />}
                </div>

                {/* Symbol */}
                <span className={`font-mono w-24 truncate ${
                  event.isTrackedAsset ? "text-zinc-200" : "text-zinc-500"
                }`}>
                  {event.pair.replace("USDT", "")}
                </span>

                {/* Size USD */}
                <span className={`font-mono text-right w-16 ${
                  isLarge ? "text-amber-300" : "text-zinc-400"
                }`}>
                  {formatUsd(event.sizeUsd)}
                </span>

                {/* Percentile bar */}
                <div className="flex-1 max-w-20 h-1 bg-zinc-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      event.percentile >= 90 ? "bg-red-500" :
                      event.percentile >= 70 ? "bg-amber-500" :
                      event.percentile >= 40 ? "bg-blue-500" :
                      "bg-zinc-600"
                    }`}
                    style={{ width: `${event.percentile}%` }}
                  />
                </div>

                {/* Source badge */}
                <span className={`text-[9px] font-mono px-1 rounded ${
                  event.source === "bybit" ? "text-amber-400/70" : "text-zinc-600"
                }`}>
                  {event.source === "bybit" ? "BY" : "AS"}
                </span>

                {/* Signal indicator */}
                {event.isActionable && (
                  <span className="text-[9px] font-mono px-1 rounded bg-amber-500/20 text-amber-400">
                    SIGNAL
                  </span>
                )}

                {/* Time */}
                <span className="text-zinc-600 font-mono text-[10px] w-8 text-right flex-shrink-0">
                  {timeAgo(event.timestamp)}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
