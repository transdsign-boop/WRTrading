import { useLiquidations } from "@/hooks/use-liquidations";
import { useState, useEffect } from "react";
import { X, History } from "lucide-react";
import { useQuery } from "@tanstack/react-query";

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
  const { liquidations } = useLiquidations();
  const [visibleLiquidations, setVisibleLiquidations] = useState<Liquidation[]>([]);
  const [fadingOut, setFadingOut] = useState<Set<string>>(new Set());
  const [showModal, setShowModal] = useState(false);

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

  // Auto-remove after 8 seconds with fade out
  useEffect(() => {
    if (visibleLiquidations.length > 0) {
      const timer = setTimeout(() => {
        const oldestId = visibleLiquidations[visibleLiquidations.length - 1]?.id;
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
      }, 8000);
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
              <div className={`flex items-center gap-2 sm:gap-6 px-3 sm:px-6 py-3 bg-zinc-900/80 backdrop-blur-sm rounded-lg w-[90vw] max-w-[320px] sm:w-80 relative ${
                liq.isActionable ? "border-animated" : "border border-zinc-800/40"
              }`}>
                {/* Asset */}
                <div className="text-xs sm:text-lg font-light tracking-wide text-white w-10 sm:w-16 shrink-0">
                  {liq.pair.replace("USDT", "")}
                </div>

                {/* Percentile - Prominent */}
                <div className="flex flex-col items-center w-12 sm:w-20 shrink-0">
                  <div className="text-lg sm:text-2xl font-extralight text-white">
                    {percentile}
                  </div>
                  <div className="text-[8px] sm:text-[10px] text-zinc-600 tracking-wide uppercase">
                    percentile
                  </div>
                </div>

                {/* Size */}
                <div className="flex flex-col items-end flex-1 min-w-0">
                  <div className="text-[11px] sm:text-sm font-light text-zinc-400 truncate w-full text-right">
                    ${parseFloat(sizeUsd).toLocaleString()}
                  </div>
                  <div className="text-[8px] sm:text-[10px] text-zinc-700 tracking-wide uppercase">
                    size
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Historical Liquidations Button */}
      <button
        onClick={() => setShowModal(true)}
        className="fixed bottom-8 right-8 z-40 p-3 bg-zinc-900/80 backdrop-blur-sm border border-zinc-800/40 rounded-full hover:border-zinc-700 hover:bg-zinc-900 transition-all group"
        title="View historical liquidations"
      >
        <History className="w-5 h-5 text-zinc-600 group-hover:text-zinc-400 transition-colors" />
      </button>

      {/* Historical Modal */}
      {showModal && <HistoricalModal onClose={() => setShowModal(false)} />}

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
      `}</style>
    </>
  );
}

function HistoricalModal({ onClose }: { onClose: () => void }) {
  const { data: historical = [], isLoading, error } = useQuery<any[]>({
    queryKey: ["historical-liquidations"],
    queryFn: async () => {
      const res = await fetch("/api/liquidations?limit=100");
      if (!res.ok) throw new Error("Failed to fetch");
      const data = await res.json();
      console.log("Historical liquidations fetched:", data.length);
      return data;
    },
    refetchInterval: 2000, // Refetch every 2 seconds to stay in sync
  });

  // Calculate percentile for a liquidation based on all historical liquidations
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-8 bg-black/80 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl w-full max-w-4xl max-h-[80vh] overflow-hidden" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-zinc-800">
          <h2 className="text-lg font-light tracking-wide">Historical Liquidations ({historical.length})</h2>
          <button
            onClick={onClose}
            className="text-zinc-500 hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="overflow-y-auto max-h-[calc(80vh-80px)] p-6 space-y-3">
          {isLoading && (
            <div className="text-center py-12 text-zinc-600">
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
                className="flex items-center justify-between py-3 border-b border-zinc-800/50 last:border-0"
              >
                <div className="flex items-center gap-4">
                  <div className="text-sm font-light w-16">
                    {liq.pair.replace("USDT", "")}
                  </div>
                  <div
                    className={`text-xs px-2 py-1 rounded ${
                      liq.side === "LONG"
                        ? "bg-lime-500/10 text-lime-400"
                        : "bg-red-500/10 text-red-500"
                    }`}
                  >
                    {liq.side}
                  </div>
                </div>

                <div className="flex items-center gap-6 text-xs text-zinc-500">
                  <div className="flex flex-col items-center">
                    <span className="text-sm text-white">{percentile}</span>
                    <span className="text-[10px] text-zinc-700 uppercase">percentile</span>
                  </div>
                  <span className="w-24 text-right">${sizeUsd.toFixed(2)}</span>
                  <span className="w-20 text-right">{new Date(liq.timestamp).toLocaleTimeString()}</span>
                </div>
              </div>
            );
          })}

          {!isLoading && !error && historical.length === 0 && (
            <div className="text-center py-12 text-zinc-600">
              No liquidations recorded
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
