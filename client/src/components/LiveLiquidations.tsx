import { useLiquidations } from "@/hooks/use-liquidations";
import { useState, useEffect } from "react";
import { X, History } from "lucide-react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useCredentialContext } from "@/lib/credential-context";

interface Liquidation {
  id: string;
  pair: string;
  side: string;
  amount: string;
  price: string;
  sizeUsd?: string;
  percentile?: number;
  isTrackedAsset?: boolean;
  isActionable?: boolean;
  timestamp: Date;
}

export function LiveLiquidations() {
  const { selectedCredentialId } = useCredentialContext();
  const { liquidations } = useLiquidations();
  const [visibleLiquidations, setVisibleLiquidations] = useState<Liquidation[]>([]);
  const [fadingOut, setFadingOut] = useState<Set<string>>(new Set());
  const [showModal, setShowModal] = useState(false);
  const [dragStart, setDragStart] = useState<number | null>(null);
  const [dragY, setDragY] = useState(0);

  // Calculate percentile for a liquidation based on all liquidations
  const calculatePercentile = (sizeUsd: number): number => {
    const sizes = liquidations
      .map((l) => parseFloat(l.amount) * parseFloat(l.price))
      .filter((v) => !isNaN(v) && v > 0)
      .sort((a, b) => a - b);

    if (sizes.length === 0) return 50;

    let position = 0;
    for (let i = 0; i < sizes.length; i++) {
      if (sizes[i] < sizeUsd) {
        position = i + 1;
      } else {
        break;
      }
    }

    const percentile = Math.round((position / sizes.length) * 100);
    return Math.max(1, Math.min(100, percentile));
  };

  // Keep only last 3 liquidations visible
  useEffect(() => {
    const latest = liquidations.slice(0, 3).map((l) => {
      const sizeUsd = l.sizeUsd ? parseFloat(l.sizeUsd) : parseFloat(l.amount) * parseFloat(l.price);
      const percentile = l.percentile ?? calculatePercentile(sizeUsd);

      return {
        id: l.id || String(l.timestamp),
        pair: l.pair,
        side: l.side,
        amount: l.amount,
        price: l.price,
        sizeUsd: l.sizeUsd || sizeUsd.toFixed(2),
        percentile: percentile,
        isTrackedAsset: l.isTrackedAsset,
        isActionable: l.isActionable,
        timestamp: l.timestamp,
      };
    });
    setVisibleLiquidations(latest);
  }, [liquidations]);

  // Auto-remove after 8 seconds (or 4 seconds for non-tracked assets) with fade out
  useEffect(() => {
    if (visibleLiquidations.length > 0) {
      const oldest = visibleLiquidations[visibleLiquidations.length - 1];
      const delay = oldest?.isTrackedAsset ? 8000 : 4000;

      const timer = setTimeout(() => {
        const oldestId = oldest?.id;
        if (oldestId) {
          // Start fade out animation
          setFadingOut((prev) => new Set(prev).add(oldestId));

          // Remove after animation completes
          setTimeout(() => {
            setVisibleLiquidations((prev) => prev.slice(0, -1));
            setFadingOut((prev) => {
              const newSet = new Set(prev);
              newSet.delete(oldestId);
              return newSet;
            });
          }, 500); // Match animation duration
        }
      }, delay);
      return () => clearTimeout(timer);
    }
  }, [visibleLiquidations]);

  // Calculate opacity based on percentile (25-99 -> 0.3-1.0)
  const getOpacity = (percentile?: number): number => {
    if (!percentile) return 0.5;
    // Map percentile 25-99 to opacity 0.3-1.0
    const normalized = (percentile - 25) / (99 - 25);
    return 0.3 + normalized * 0.7;
  };

  return (
    <>
      {/* Floating Cards - Centered at Bottom */}
      <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-40 flex flex-col-reverse items-center gap-3 pointer-events-none">
        {visibleLiquidations.map((liq, index) => {
          const isFadingOut = fadingOut.has(liq.id);
          const percentile = liq.percentile ?? 50;
          const sizeUsd = liq.sizeUsd ?? (parseFloat(liq.amount) * parseFloat(liq.price)).toFixed(2);
          const opacity = getOpacity(liq.percentile);

          if (liq.isActionable) {
            console.log(`🎯 Rendering actionable liquidation: ${liq.pair} - isActionable: ${liq.isActionable}`);
          }

          return (
            <div
              key={liq.id}
              onClick={() => setShowModal(true)}
              className={`pointer-events-auto cursor-pointer relative ${
                isFadingOut ? "animate-fade-out" : "animate-fade-in"
              }`}
              style={{
                animationDelay: isFadingOut ? "0s" : `${index * 0.1}s`,
                opacity,
              }}
            >
              <div className={`flex flex-col gap-2 px-3 sm:px-6 py-3 bg-white/95 dark:bg-zinc-900/80 backdrop-blur-sm rounded-lg w-[90vw] max-w-[320px] sm:w-80 relative ${
                liq.isActionable ? "border-animated" : "border border-zinc-400 dark:border-zinc-800/40"
              }`}>
                {/* Liquidation Type Label */}
                <div className="text-center">
                  <span className={`text-[10px] sm:text-xs font-light tracking-wide uppercase ${
                    liq.side.toUpperCase() === "LONG"
                      ? "text-red-600 dark:text-red-400"
                      : "text-lime-600 dark:text-lime-400"
                  }`}>
                    {liq.side.toUpperCase() === "LONG" ? "Long" : "Short"} Liquidated
                  </span>
                </div>

                {/* Main Content */}
                <div className="flex items-center gap-2 sm:gap-6">
                  {/* Asset */}
                  <div className="text-xs sm:text-lg font-light tracking-wide text-zinc-950 dark:text-white w-10 sm:w-16 shrink-0">
                    {liq.pair.replace("USDT", "")}
                  </div>

                  {/* Percentile - Prominent */}
                  <div className="flex flex-col items-center w-12 sm:w-20 shrink-0">
                    <div className="text-lg sm:text-2xl font-extralight text-zinc-950 dark:text-white">
                      {percentile}
                    </div>
                    <div className="text-[8px] sm:text-[10px] text-zinc-950 dark:text-zinc-600 tracking-wide uppercase">
                      percentile
                    </div>
                  </div>

                  {/* Size */}
                  <div className="flex flex-col items-end flex-1 min-w-0">
                    <div className="text-[11px] sm:text-sm font-light text-zinc-950 dark:text-zinc-400 truncate w-full text-right">
                      ${parseFloat(sizeUsd).toLocaleString()}
                    </div>
                    <div className="text-[8px] sm:text-[10px] text-zinc-950 dark:text-zinc-700 tracking-wide uppercase">
                      size
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Pull-up Tab */}
      <div
        className="fixed bottom-2 left-1/2 -translate-x-1/2 z-40 cursor-pointer"
        onMouseDown={(e) => {
          setDragStart(e.clientY);
          setShowModal(true);
        }}
        onTouchStart={(e) => {
          setDragStart(e.touches[0].clientY);
          setShowModal(true);
        }}
      >
        <div className="w-16 h-1 bg-cyan-400/60 rounded-full pull-up-bar-pulse historical-indicator" />
      </div>

      {/* Historical Modal */}
      {showModal && (
        <HistoricalModal
          onClose={() => {
            setShowModal(false);
            setDragY(0);
          }}
          dragStart={dragStart}
          setDragStart={setDragStart}
          dragY={dragY}
          setDragY={setDragY}
        />
      )}

      <style>{`
        @keyframes fadeIn {
          from {
            opacity: 0;
            transform: translateY(20px);
          }
          to {
            transform: translateY(0);
          }
        }

        @keyframes fadeOut {
          from {
            transform: translateY(0);
          }
          to {
            opacity: 0;
            transform: translateY(-20px);
          }
        }

        @keyframes borderRotate {
          0% {
            background-position: 0% 50%;
          }
          50% {
            background-position: 100% 50%;
          }
          100% {
            background-position: 0% 50%;
          }
        }

        @keyframes barPulse {
          0%, 100% {
            opacity: 0.6;
          }
          50% {
            opacity: 1;
          }
        }

        .animate-fade-in {
          animation: fadeIn 0.5s ease-out both;
        }

        .animate-fade-out {
          animation: fadeOut 0.5s ease-out both;
        }

        .border-animated {
          border: 2px solid transparent;
          background:
            linear-gradient(rgb(24 24 27 / 0.8), rgb(24 24 27 / 0.8)) padding-box,
            linear-gradient(90deg,
              rgba(255, 255, 255, 0.1),
              rgba(255, 255, 255, 0.8),
              rgba(255, 255, 255, 0.1)
            ) border-box;
          background-size: 200% 100%;
          animation: borderRotate 2s linear infinite;
        }

        .pull-up-bar-pulse {
          animation: barPulse 2s ease-in-out infinite;
        }
      `}</style>
    </>
  );
}

interface Trade {
  id: string;
  credentialId: string;
  positionId: string | null;
  tradeType: string;
  side: string;
  symbol: string;
  price: string;
  size: string;
  costUsd: string;
  leverage: number | null;
  status: string;
  executedAt: string;
}

interface Credential {
  id: string;
  name: string;
  exchange: string;
  isActive: boolean;
  createdAt: string;
  apiKeyPreview: string;
}

interface HistoricalModalProps {
  onClose: () => void;
  dragStart: number | null;
  setDragStart: (value: number | null) => void;
  dragY: number;
  setDragY: (value: number) => void;
}

function HistoricalModal({ onClose, dragStart, setDragStart, dragY, setDragY }: HistoricalModalProps) {
  const { selectedCredentialId } = useCredentialContext();
  const [activeTab, setActiveTab] = useState<"liquidations" | "trades" | "consolidated">("liquidations");

  // Initialize to 80% height on mount
  useEffect(() => {
    setDragY(window.innerHeight * 0.8);
  }, []);

  const handleMouseMove = (e: MouseEvent) => {
    if (dragStart !== null) {
      const delta = dragStart - e.clientY;
      setDragY(Math.max(0, delta));
    }
  };

  const handleTouchMove = (e: TouchEvent) => {
    if (dragStart !== null) {
      const delta = dragStart - e.touches[0].clientY;
      setDragY(Math.max(0, delta));
    }
  };

  const handleDragEnd = () => {
    if (dragY < window.innerHeight * 0.3) {
      onClose();
    } else {
      setDragY(window.innerHeight * 0.8);
    }
    setDragStart(null);
  };

  useEffect(() => {
    if (dragStart !== null) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleDragEnd);
      window.addEventListener('touchmove', handleTouchMove);
      window.addEventListener('touchend', handleDragEnd);
      return () => {
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleDragEnd);
        window.removeEventListener('touchmove', handleTouchMove);
        window.removeEventListener('touchend', handleDragEnd);
      };
    }
  }, [dragStart, dragY]);

  const { data: rawHistorical = [], isLoading, error } = useQuery<any[]>({
    queryKey: ["historical-liquidations"],
    queryFn: async () => {
      // Get last 500 liquidations for historical view
      const res = await fetch("/api/liquidations?limit=500");
      if (!res.ok) throw new Error("Failed to fetch");
      const data = await res.json();
      console.log("Historical liquidations fetched:", data.length);
      return data;
    },
    refetchInterval: 10000, // Refetch every 10 seconds to stay in sync
    placeholderData: keepPreviousData, // Keep showing previous data while loading
  });

  // Use all historical liquidations without deduplication
  const historical = rawHistorical;

  const { data: trades = [], isLoading: isLoadingTrades, error: tradesError } = useQuery<Trade[]>({
    queryKey: ["historical-trades", selectedCredentialId],
    queryFn: async () => {
      const url = selectedCredentialId
        ? `/api/trading/trades?limit=100&credentialId=${selectedCredentialId}`
        : "/api/trading/trades?limit=100";
      const res = await fetch(url);
      if (!res.ok) throw new Error("Failed to fetch trades");
      return res.json();
    },
    enabled: !!selectedCredentialId,
    refetchInterval: 10000,
    placeholderData: keepPreviousData, // Keep showing previous credential's trades while loading
  });

  const { data: credentials = [] } = useQuery<Credential[]>({
    queryKey: ["credentials"],
    queryFn: async () => {
      const res = await fetch("/api/credentials");
      if (!res.ok) throw new Error("Failed to fetch credentials");
      return res.json();
    },
  });

  // Helper to get credential name from ID
  const getCredentialName = (credentialId: string): string => {
    const credential = credentials.find(c => c.id === credentialId);
    return credential?.name || 'Unknown';
  };

  // Calculate percentile for a liquidation based on last 500 liquidations
  const calculatePercentile = (sizeUsd: number): number => {
    const sizes = historical
      .map((l) => parseFloat(l.amount) * parseFloat(l.price))
      .filter((v) => !isNaN(v) && v > 0)
      .sort((a, b) => a - b);

    if (sizes.length === 0) return 50;

    let position = 0;
    for (let i = 0; i < sizes.length; i++) {
      if (sizes[i] < sizeUsd) {
        position = i + 1;
      } else {
        break;
      }
    }

    const percentile = Math.round((position / sizes.length) * 100);
    return Math.max(1, Math.min(100, percentile));
  };

  // Group liquidations by 5-minute intervals PER ASSET
  const consolidatedLiquidations = (() => {
    if (historical.length === 0) return [];

    // Group by 5-minute interval AND asset
    const groups: { [key: string]: {
      intervalStart: Date;
      asset: string;
      liquidations: any[];
      totalSizeUsd: number;
      longSize: number;
      shortSize: number;
    }} = {};

    historical.forEach(liq => {
      const timestamp = new Date(liq.timestamp);
      // Round down to nearest 5-minute interval
      const intervalStart = new Date(Math.floor(timestamp.getTime() / (5 * 60 * 1000)) * (5 * 60 * 1000));
      const asset = liq.pair.replace("USDT", "");
      const key = `${intervalStart.toISOString()}_${asset}`;

      const sizeUsd = parseFloat(liq.amount) * parseFloat(liq.price);

      if (!groups[key]) {
        groups[key] = {
          intervalStart,
          asset,
          liquidations: [],
          totalSizeUsd: 0,
          longSize: 0,
          shortSize: 0
        };
      }

      groups[key].liquidations.push(liq);
      groups[key].totalSizeUsd += sizeUsd;

      if (liq.side.toUpperCase() === "LONG") {
        groups[key].longSize += sizeUsd;
      } else {
        groups[key].shortSize += sizeUsd;
      }
    });

    // Convert to array and sort by time (most recent first)
    const groupArray = Object.values(groups).sort((a, b) =>
      b.intervalStart.getTime() - a.intervalStart.getTime()
    );

    // Calculate percentiles for each group based on all groups
    const allGroupSizes = groupArray.map(g => g.totalSizeUsd).sort((a, b) => a - b);

    return groupArray.map(group => {
      let position = 0;
      for (let i = 0; i < allGroupSizes.length; i++) {
        if (allGroupSizes[i] < group.totalSizeUsd) {
          position = i + 1;
        } else {
          break;
        }
      }
      const percentile = Math.round((position / allGroupSizes.length) * 100);

      return {
        ...group,
        percentile: Math.max(1, Math.min(100, percentile))
      };
    });
  })();

  const modalHeight = dragY > 0 ? dragY : window.innerHeight * 0.8;

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm transition-opacity"
        onClick={onClose}
        style={{ opacity: dragY > 0 ? Math.min(dragY / (window.innerHeight * 0.8), 1) : 1 }}
      />

      {/* Modal */}
      <div
        className="fixed bottom-0 left-0 right-0 z-[60] bg-white dark:bg-zinc-900 border-t border-zinc-400 dark:border-zinc-800 rounded-t-3xl overflow-hidden"
        style={{
          height: `${modalHeight}px`,
          transition: dragStart !== null ? 'none' : 'height 0.3s ease-out',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag Handle */}
        <div
          className="flex justify-center py-4 cursor-grab active:cursor-grabbing"
          onMouseDown={(e) => setDragStart(e.clientY)}
          onTouchStart={(e) => setDragStart(e.touches[0].clientY)}
        >
          <div className="w-12 h-1 bg-zinc-400 dark:bg-zinc-700 rounded-full" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 pb-4 border-b border-zinc-400 dark:border-zinc-800">
          <div className="flex items-center gap-3 sm:gap-6">
            <button
              onClick={() => setActiveTab("liquidations")}
              className={`text-sm sm:text-lg font-light tracking-wide transition-colors ${
                activeTab === "liquidations" ? "text-zinc-950 dark:text-white" : "text-zinc-600 hover:text-zinc-900 dark:hover:text-zinc-400"
              }`}
            >
              <span className="hidden sm:inline">Liquidations ({historical.length})</span>
              <span className="sm:hidden">Liq ({historical.length})</span>
            </button>
            <button
              onClick={() => setActiveTab("consolidated")}
              className={`text-sm sm:text-lg font-light tracking-wide transition-colors ${
                activeTab === "consolidated" ? "text-zinc-950 dark:text-white" : "text-zinc-600 hover:text-zinc-900 dark:hover:text-zinc-400"
              }`}
            >
              <span className="hidden sm:inline">Consolidated</span>
              <span className="sm:hidden">5m</span>
            </button>
            <button
              onClick={() => setActiveTab("trades")}
              className={`text-sm sm:text-lg font-light tracking-wide transition-colors ${
                activeTab === "trades" ? "text-zinc-950 dark:text-white" : "text-zinc-600 hover:text-zinc-900 dark:hover:text-zinc-400"
              }`}
            >
              Trades ({trades.length})
            </button>
          </div>
          <button
            onClick={onClose}
            className="text-zinc-600 dark:text-zinc-500 hover:text-zinc-950 dark:hover:text-white transition-colors"
          >
            <X className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="overflow-y-auto p-3 sm:p-6 space-y-2 sm:space-y-3" style={{ height: 'calc(100% - 120px)' }}>
          {activeTab === "liquidations" && (
            <>
              {isLoading && (
                <div className="text-center py-12 text-zinc-900 dark:text-zinc-600">
                  Loading...
                </div>
              )}

              {error && (
                <div className="text-center py-12 text-red-500">
                  Error loading liquidations
                </div>
              )}

              {!isLoading && !error && historical.map((liq) => {
                const sizeUsd = parseFloat(liq.amount) * parseFloat(liq.price);
                const percentile = calculatePercentile(sizeUsd);
                return (
                  <div
                    key={liq.id}
                    className="flex flex-col py-2 sm:py-3 border-b border-zinc-300 dark:border-zinc-800/50 last:border-0 gap-1"
                  >
                    {/* Liquidation Type Header */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-shrink">
                        <div className="text-xs sm:text-sm font-light w-12 sm:w-16 text-zinc-950 dark:text-white truncate">
                          {liq.pair.replace("USDT", "")}
                        </div>
                        <div className={`text-[9px] sm:text-[10px] font-light tracking-wide uppercase ${
                          liq.side.toUpperCase() === "LONG"
                            ? "text-red-600 dark:text-red-400"
                            : "text-lime-600 dark:text-lime-400"
                        }`}>
                          {liq.side.toUpperCase() === "LONG" ? "Long" : "Short"} Liquidated
                        </div>
                      </div>

                      <div className="flex items-center gap-2 sm:gap-6 text-[10px] sm:text-xs text-zinc-950 dark:text-zinc-500 flex-shrink-0">
                        <div className="flex flex-col items-center">
                          <span className="text-xs sm:text-sm text-zinc-950 dark:text-white">{percentile}</span>
                          <span className="text-[8px] sm:text-[10px] text-zinc-950 dark:text-zinc-700 uppercase hidden sm:block">percentile</span>
                          <span className="text-[8px] sm:text-[10px] text-zinc-950 dark:text-zinc-700 uppercase sm:hidden">%ile</span>
                        </div>
                        <span className="w-16 sm:w-24 text-right">${sizeUsd.toFixed(0)}</span>
                        <span className="w-12 sm:w-20 text-right hidden sm:block">{new Date(liq.timestamp).toLocaleTimeString()}</span>
                        <span className="w-10 text-right sm:hidden">{new Date(liq.timestamp).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}</span>
                      </div>
                    </div>
                  </div>
                );
              })}

              {!isLoading && !error && historical.length === 0 && (
                <div className="text-center py-12 text-zinc-900 dark:text-zinc-600">
                  No liquidations recorded
                </div>
              )}
            </>
          )}

          {activeTab === "consolidated" && (
            <>
              {isLoading && (
                <div className="text-center py-12 text-zinc-900 dark:text-zinc-600">
                  Loading...
                </div>
              )}

              {error && (
                <div className="text-center py-12 text-red-500">
                  Error loading liquidations
                </div>
              )}

              {!isLoading && !error && (
                <div className="mb-4 text-center text-xs text-zinc-500">
                  {consolidatedLiquidations.length} intervals • 5-minute groupings
                </div>
              )}

              {!isLoading && !error && consolidatedLiquidations.map((group) => {
                const longPercent = group.totalSizeUsd > 0 ? (group.longSize / group.totalSizeUsd) * 100 : 50;
                const shortPercent = 100 - longPercent;
                const dominantSide = longPercent > shortPercent ? "LONG" : "SHORT";

                return (
                  <div
                    key={`${group.intervalStart.toISOString()}_${group.asset}`}
                    className="flex flex-col py-2 sm:py-3 border-b border-zinc-300 dark:border-zinc-800/50 last:border-0 gap-1"
                  >
                    {/* Main Row */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-shrink">
                        <div className="text-xs sm:text-sm font-light w-12 sm:w-16 text-zinc-950 dark:text-white truncate">
                          {group.asset}
                        </div>
                        <div className="text-[10px] sm:text-xs text-zinc-600 dark:text-zinc-500">
                          {group.intervalStart.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
                        </div>
                        <div className={`text-[9px] sm:text-[10px] font-light tracking-wide uppercase ${
                          dominantSide === "LONG"
                            ? "text-red-600 dark:text-red-400"
                            : "text-lime-600 dark:text-lime-400"
                        }`}>
                          {dominantSide === "LONG" ? `${longPercent.toFixed(0)}% L` : `${shortPercent.toFixed(0)}% S`}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 sm:gap-6 text-[10px] sm:text-xs text-zinc-950 dark:text-zinc-500 flex-shrink-0">
                        <div className="flex flex-col items-center">
                          <span className="text-xs sm:text-sm text-zinc-950 dark:text-white">{group.percentile}</span>
                          <span className="text-[8px] sm:text-[10px] text-zinc-950 dark:text-zinc-700 uppercase hidden sm:block">percentile</span>
                          <span className="text-[8px] sm:text-[10px] text-zinc-950 dark:text-zinc-700 uppercase sm:hidden">%ile</span>
                        </div>
                        <span className="w-16 sm:w-24 text-right">${group.totalSizeUsd.toFixed(0)}</span>
                        <span className="w-8 sm:w-12 text-right text-zinc-600 dark:text-zinc-600">{group.liquidations.length}x</span>
                      </div>
                    </div>
                  </div>
                );
              })}

              {!isLoading && !error && consolidatedLiquidations.length === 0 && (
                <div className="text-center py-12 text-zinc-900 dark:text-zinc-600">
                  No liquidations recorded
                </div>
              )}
            </>
          )}

          {activeTab === "trades" && (
            <>
              {isLoadingTrades && (
                <div className="text-center py-12 text-zinc-900 dark:text-zinc-600">
                  Loading...
                </div>
              )}

              {tradesError && (
                <div className="text-center py-12 text-red-500">
                  Error loading trades
                </div>
              )}

              {!isLoadingTrades && !tradesError && trades.map((trade) => {
                const isEntry = trade.tradeType === "ENTRY" || trade.tradeType === "DCA";
                const isClosing = trade.tradeType === "TAKE_PROFIT" || trade.tradeType === "STOP_LOSS" || trade.tradeType === "MANUAL" || trade.tradeType === "EMERGENCY";
                const credentialName = getCredentialName(trade.credentialId);
                const costValue = parseFloat(trade.costUsd);
                const isProfit = costValue >= 0;
                return (
                  <div
                    key={trade.id}
                    className="flex items-center justify-between py-2 sm:py-3 border-b border-zinc-300 dark:border-zinc-800/50 last:border-0 gap-2"
                  >
                    <div className="flex items-center gap-1.5 sm:gap-4 min-w-0 flex-shrink overflow-x-auto">
                      <div className="text-xs sm:text-sm font-light w-10 sm:w-16 text-zinc-950 dark:text-white truncate flex-shrink-0">
                        {trade.symbol.replace("USDT", "")}
                      </div>
                      <div className="text-[9px] sm:text-xs px-1 sm:px-2 py-0.5 sm:py-1 rounded whitespace-nowrap flex-shrink-0 bg-cyan-500/10 text-cyan-400">
                        {credentialName}
                      </div>
                      <div
                        className={`text-[9px] sm:text-xs px-1 sm:px-2 py-0.5 sm:py-1 rounded whitespace-nowrap flex-shrink-0 ${
                          trade.tradeType === "ENTRY"
                            ? "bg-lime-500/10 text-lime-400"
                            : trade.tradeType === "DCA"
                            ? "bg-blue-500/10 text-blue-400"
                            : trade.tradeType === "TAKE_PROFIT"
                            ? "bg-lime-500/10 text-lime-400"
                            : "bg-red-500/10 text-red-500"
                        }`}
                      >
                        <span className="hidden sm:inline">{trade.tradeType.replace("_", " ")}</span>
                        <span className="sm:hidden">{trade.tradeType === "TAKE_PROFIT" ? "TP" : trade.tradeType === "STOP_LOSS" ? "SL" : trade.tradeType}</span>
                      </div>
                      <div
                        className={`text-[9px] sm:text-xs px-1 sm:px-2 py-0.5 sm:py-1 rounded whitespace-nowrap flex-shrink-0 ${
                          trade.side === "BUY"
                            ? "bg-lime-500/10 text-lime-400"
                            : "bg-red-500/10 text-red-500"
                        }`}
                      >
                        {trade.side}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 sm:gap-6 text-[10px] sm:text-xs text-zinc-950 dark:text-zinc-500 flex-shrink-0">
                      <span className="w-12 sm:w-24 text-right">${parseFloat(trade.price) >= 1 ? parseFloat(trade.price).toFixed(2) : parseFloat(trade.price).toFixed(6)}</span>
                      <span className={`w-12 sm:w-24 text-right hidden sm:block ${isClosing ? (isProfit ? "text-lime-400" : "text-red-500") : ""}`}>
                        {isClosing ? (isProfit ? "+" : "") : "$"}{costValue.toFixed(2)}
                      </span>
                      <span className="w-10 sm:w-20 text-right hidden sm:block">{new Date(trade.executedAt).toLocaleTimeString()}</span>
                      <span className="w-10 text-right sm:hidden">{new Date(trade.executedAt).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}</span>
                    </div>
                  </div>
                );
              })}

              {!isLoadingTrades && !tradesError && trades.length === 0 && (
                <div className="text-center py-12 text-zinc-900 dark:text-zinc-600">
                  No trades recorded
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
