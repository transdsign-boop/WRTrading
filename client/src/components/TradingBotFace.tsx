import { useEffect, useState, useRef } from "react";
import { cn } from "@/lib/utils";

interface TradingBotFaceProps {
  closedPositionsCount: number;
  lastClosedPosition?: {
    realizedPnl: string;
    symbol: string;
    side: string;
  } | null;
  isBlocked?: boolean;
  blockReason?: string | null;
  liquidationRegime?: 'high-risk' | 'low-risk' | 'mixed' | null;
  currentHour?: string | null;
}

export function TradingBotFace({ closedPositionsCount, lastClosedPosition, isBlocked, blockReason, liquidationRegime, currentHour }: TradingBotFaceProps) {
  const [expression, setExpression] = useState<"neutral" | "happy" | "sad" | "thinking" | "sleeping">("neutral");
  const [blink, setBlink] = useState(false);
  const prevCountRef = useRef(closedPositionsCount);

  // Override expression to sleeping when trading is blocked
  const displayExpression = isBlocked ? "sleeping" : expression;

  // React to new trades
  useEffect(() => {
    if (closedPositionsCount > prevCountRef.current && lastClosedPosition) {
      const pnl = parseFloat(lastClosedPosition.realizedPnl || "0");

      // Show reaction based on trade result
      if (pnl > 0) {
        setExpression("happy");
        setTimeout(() => setExpression("neutral"), 3000);
      } else if (pnl < 0) {
        setExpression("sad");
        setTimeout(() => setExpression("neutral"), 3000);
      }
    }
    prevCountRef.current = closedPositionsCount;
  }, [closedPositionsCount, lastClosedPosition]);

  // Random blinking
  useEffect(() => {
    const blinkInterval = setInterval(() => {
      setBlink(true);
      setTimeout(() => setBlink(false), 150);
    }, 3000 + Math.random() * 2000);

    return () => clearInterval(blinkInterval);
  }, []);

  // Occasional thinking expression when idle
  useEffect(() => {
    if (expression === "neutral") {
      const thinkInterval = setInterval(() => {
        setExpression("thinking");
        setTimeout(() => setExpression("neutral"), 2000);
      }, 10000 + Math.random() * 5000);

      return () => clearInterval(thinkInterval);
    }
  }, [expression]);

  const getStrokeColor = () => {
    switch (displayExpression) {
      case "happy":
        return "stroke-lime-400";
      case "sad":
        return "stroke-red-500";
      case "sleeping":
        return "stroke-zinc-600 dark:stroke-zinc-600 light:stroke-zinc-400";
      default:
        return "stroke-zinc-400 dark:stroke-zinc-400 light:stroke-zinc-600";
    }
  };

  return (
    <div className="flex flex-col items-center justify-center animate-float-bot">
      <svg
        width="80"
        height="80"
        viewBox="0 0 80 80"
        className={cn("transition-all duration-500", getStrokeColor())}
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {/* Head outline */}
        <rect x="10" y="15" width="60" height="55" rx="12" className="transition-all duration-300" />

        {/* Antenna */}
        <line x1="40" y1="15" x2="40" y2="5" className="transition-all duration-300" />
        <circle cx="40" cy="3" r="2" className="animate-pulse" fill="currentColor" />

        {/* Left Eye */}
        {displayExpression === "sleeping" ? (
          <line x1="25" y1="32" x2="32" y2="32" className="transition-all duration-300" />
        ) : blink ? (
          <line x1="25" y1="32" x2="32" y2="32" className="transition-all duration-150" />
        ) : displayExpression === "happy" ? (
          <path d="M 25 32 Q 28.5 28 32 32" className="transition-all duration-300" />
        ) : displayExpression === "sad" ? (
          <path d="M 25 35 Q 28.5 32 32 35" className="transition-all duration-300" />
        ) : (
          <circle cx="28.5" cy="32" r="3.5" className="transition-all duration-300" />
        )}

        {/* Right Eye */}
        {displayExpression === "sleeping" ? (
          <line x1="48" y1="32" x2="55" y2="32" className="transition-all duration-300" />
        ) : blink ? (
          <line x1="48" y1="32" x2="55" y2="32" className="transition-all duration-150" />
        ) : displayExpression === "happy" ? (
          <path d="M 48 32 Q 51.5 28 55 32" className="transition-all duration-300" />
        ) : displayExpression === "sad" ? (
          <path d="M 48 35 Q 51.5 32 55 35" className="transition-all duration-300" />
        ) : (
          <circle cx="51.5" cy="32" r="3.5" className="transition-all duration-300" />
        )}

        {/* Mouth */}
        {displayExpression === "sleeping" ? (
          <ellipse cx="40" cy="52" rx="3" ry="1.5" className="transition-all duration-300" />
        ) : displayExpression === "happy" ? (
          <path d="M 28 50 Q 40 58 52 50" className="transition-all duration-300" />
        ) : displayExpression === "sad" ? (
          <path d="M 28 55 Q 40 48 52 55" className="transition-all duration-300" />
        ) : displayExpression === "thinking" ? (
          <ellipse cx="40" cy="52" rx="4" ry="2" className="transition-all duration-300" />
        ) : (
          <line x1="30" y1="52" x2="50" y2="52" className="transition-all duration-300" />
        )}

        {/* Glow effect for happy */}
        {displayExpression === "happy" && (
          <rect
            x="10"
            y="15"
            width="60"
            height="55"
            rx="12"
            className="stroke-lime-400 animate-ping opacity-20"
            strokeWidth="3"
          />
        )}

        {/* Z's for sleeping */}
        {displayExpression === "sleeping" && (
          <g className="animate-pulse">
            <text x="62" y="28" className="text-[10px] fill-current opacity-60">Z</text>
            <text x="68" y="22" className="text-[8px] fill-current opacity-40">Z</text>
            <text x="72" y="18" className="text-[6px] fill-current opacity-20">Z</text>
          </g>
        )}
      </svg>

      {/* Status indicator */}
      <div className={cn(
        "text-[8px] mt-1 font-light tracking-wider uppercase transition-all duration-300 text-center max-w-[160px]",
        displayExpression === "happy" ? "text-lime-400" :
        displayExpression === "sad" ? "text-red-500" :
        displayExpression === "sleeping" ? "text-zinc-600" :
        liquidationRegime === 'high-risk' ? "text-purple-400" :
        liquidationRegime === 'low-risk' ? "text-cyan-400" :
        "text-zinc-500"
      )}>
        {displayExpression === "sleeping" && (blockReason || "Trades Blocked")}
        {displayExpression === "happy" && !isBlocked && "Win!"}
        {displayExpression === "sad" && !isBlocked && "Loss"}
        {displayExpression === "thinking" && !isBlocked && "Processing..."}
        {displayExpression === "neutral" && !isBlocked && liquidationRegime && (
          <div className="flex flex-col gap-0.5">
            <div>{currentHour || 'Now'}</div>
            <div className={cn(
              "font-medium",
              liquidationRegime === 'high-risk' && "text-purple-400",
              liquidationRegime === 'low-risk' && "text-cyan-400",
              liquidationRegime === 'mixed' && "text-zinc-400"
            )}>
              {liquidationRegime === 'high-risk' && '🎯 Risk On'}
              {liquidationRegime === 'low-risk' && '📊 Risk Off'}
              {liquidationRegime === 'mixed' && '➖ Mixed'}
            </div>
          </div>
        )}
        {displayExpression === "neutral" && !isBlocked && !liquidationRegime && "Monitoring"}
      </div>
    </div>
  );
}
