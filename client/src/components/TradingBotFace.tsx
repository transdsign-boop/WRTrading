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
  const [pulse, setPulse] = useState(false);
  const prevCountRef = useRef(closedPositionsCount);

  // Override expression to sleeping when trading is blocked
  const displayExpression = isBlocked ? "sleeping" : expression;

  // React to new trades
  useEffect(() => {
    if (closedPositionsCount > prevCountRef.current && lastClosedPosition) {
      const pnl = parseFloat(lastClosedPosition.realizedPnl || "0");
      setPulse(true);
      setTimeout(() => setPulse(false), 500);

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

  const getAccentColor = () => {
    switch (displayExpression) {
      case "happy":
        return "#a3e635"; // lime-400
      case "sad":
        return "#ef4444"; // red-500
      case "sleeping":
        return "#52525b"; // zinc-600
      default:
        return "#a1a1aa"; // zinc-400
    }
  };

  const getGlowColor = () => {
    switch (displayExpression) {
      case "happy":
        return "rgba(163, 230, 53, 0.3)";
      case "sad":
        return "rgba(239, 68, 68, 0.2)";
      default:
        return "rgba(161, 161, 170, 0.1)";
    }
  };

  return (
    <div className="flex flex-col items-center justify-center">
      <div
        className={cn(
          "relative transition-transform duration-300",
          pulse && "scale-110"
        )}
      >
        <svg
          width="72"
          height="72"
          viewBox="0 0 72 72"
          className="transition-all duration-500"
          fill="none"
        >
          {/* Outer glow ring */}
          <circle
            cx="36"
            cy="36"
            r="34"
            stroke={getAccentColor()}
            strokeWidth="1"
            opacity={displayExpression === "sleeping" ? 0.2 : 0.4}
            className="transition-all duration-500"
          />

          {/* Inner ring */}
          <circle
            cx="36"
            cy="36"
            r="28"
            stroke={getAccentColor()}
            strokeWidth="1.5"
            opacity={displayExpression === "sleeping" ? 0.3 : 0.6}
            className="transition-all duration-500"
          />

          {/* Center hexagon background */}
          <path
            d="M36 8 L58 20 L58 52 L36 64 L14 52 L14 20 Z"
            fill="rgba(24, 24, 27, 0.8)"
            stroke={getAccentColor()}
            strokeWidth="1.5"
            opacity={displayExpression === "sleeping" ? 0.4 : 0.8}
            className="transition-all duration-500"
          />

          {/* Left eye */}
          {displayExpression === "sleeping" ? (
            <line
              x1="24"
              y1="32"
              x2="32"
              y2="32"
              stroke={getAccentColor()}
              strokeWidth="2"
              strokeLinecap="round"
              className="transition-all duration-300"
            />
          ) : blink ? (
            <line
              x1="24"
              y1="32"
              x2="32"
              y2="32"
              stroke={getAccentColor()}
              strokeWidth="2"
              strokeLinecap="round"
              className="transition-all duration-150"
            />
          ) : displayExpression === "happy" ? (
            <path
              d="M 24 34 Q 28 28 32 34"
              stroke={getAccentColor()}
              strokeWidth="2"
              strokeLinecap="round"
              fill="none"
              className="transition-all duration-300"
            />
          ) : displayExpression === "sad" ? (
            <path
              d="M 24 30 Q 28 34 32 30"
              stroke={getAccentColor()}
              strokeWidth="2"
              strokeLinecap="round"
              fill="none"
              className="transition-all duration-300"
            />
          ) : (
            <>
              <circle
                cx="28"
                cy="32"
                r="4"
                fill={getAccentColor()}
                opacity="0.2"
                className="transition-all duration-300"
              />
              <circle
                cx="28"
                cy="32"
                r="2"
                fill={getAccentColor()}
                className="transition-all duration-300"
              />
            </>
          )}

          {/* Right eye */}
          {displayExpression === "sleeping" ? (
            <line
              x1="40"
              y1="32"
              x2="48"
              y2="32"
              stroke={getAccentColor()}
              strokeWidth="2"
              strokeLinecap="round"
              className="transition-all duration-300"
            />
          ) : blink ? (
            <line
              x1="40"
              y1="32"
              x2="48"
              y2="32"
              stroke={getAccentColor()}
              strokeWidth="2"
              strokeLinecap="round"
              className="transition-all duration-150"
            />
          ) : displayExpression === "happy" ? (
            <path
              d="M 40 34 Q 44 28 48 34"
              stroke={getAccentColor()}
              strokeWidth="2"
              strokeLinecap="round"
              fill="none"
              className="transition-all duration-300"
            />
          ) : displayExpression === "sad" ? (
            <path
              d="M 40 30 Q 44 34 48 30"
              stroke={getAccentColor()}
              strokeWidth="2"
              strokeLinecap="round"
              fill="none"
              className="transition-all duration-300"
            />
          ) : (
            <>
              <circle
                cx="44"
                cy="32"
                r="4"
                fill={getAccentColor()}
                opacity="0.2"
                className="transition-all duration-300"
              />
              <circle
                cx="44"
                cy="32"
                r="2"
                fill={getAccentColor()}
                className="transition-all duration-300"
              />
            </>
          )}

          {/* Mouth / indicator */}
          {displayExpression === "sleeping" ? (
            <line
              x1="32"
              y1="46"
              x2="40"
              y2="46"
              stroke={getAccentColor()}
              strokeWidth="2"
              strokeLinecap="round"
              opacity="0.5"
              className="transition-all duration-300"
            />
          ) : displayExpression === "happy" ? (
            <path
              d="M 28 44 Q 36 52 44 44"
              stroke={getAccentColor()}
              strokeWidth="2"
              strokeLinecap="round"
              fill="none"
              className="transition-all duration-300"
            />
          ) : displayExpression === "sad" ? (
            <path
              d="M 28 50 Q 36 44 44 50"
              stroke={getAccentColor()}
              strokeWidth="2"
              strokeLinecap="round"
              fill="none"
              className="transition-all duration-300"
            />
          ) : displayExpression === "thinking" ? (
            <circle
              cx="36"
              cy="47"
              r="3"
              fill={getAccentColor()}
              opacity="0.6"
              className="animate-pulse transition-all duration-300"
            />
          ) : (
            <line
              x1="30"
              y1="47"
              x2="42"
              y2="47"
              stroke={getAccentColor()}
              strokeWidth="2"
              strokeLinecap="round"
              className="transition-all duration-300"
            />
          )}

          {/* Scanning line effect for neutral/thinking */}
          {(displayExpression === "neutral" || displayExpression === "thinking") && !isBlocked && (
            <line
              x1="20"
              y1="36"
              x2="52"
              y2="36"
              stroke={getAccentColor()}
              strokeWidth="1"
              opacity="0.3"
              className="animate-pulse"
            />
          )}

          {/* Corner accents */}
          <path
            d="M 18 14 L 14 14 L 14 18"
            stroke={getAccentColor()}
            strokeWidth="1.5"
            strokeLinecap="round"
            opacity="0.5"
          />
          <path
            d="M 54 14 L 58 14 L 58 18"
            stroke={getAccentColor()}
            strokeWidth="1.5"
            strokeLinecap="round"
            opacity="0.5"
          />
          <path
            d="M 14 54 L 14 58 L 18 58"
            stroke={getAccentColor()}
            strokeWidth="1.5"
            strokeLinecap="round"
            opacity="0.5"
          />
          <path
            d="M 58 54 L 58 58 L 54 58"
            stroke={getAccentColor()}
            strokeWidth="1.5"
            strokeLinecap="round"
            opacity="0.5"
          />

          {/* Z's for sleeping */}
          {displayExpression === "sleeping" && (
            <g className="animate-pulse" fill={getAccentColor()}>
              <text x="52" y="24" className="text-[10px] font-light" opacity="0.6">z</text>
              <text x="56" y="18" className="text-[8px] font-light" opacity="0.4">z</text>
              <text x="59" y="14" className="text-[6px] font-light" opacity="0.2">z</text>
            </g>
          )}

          {/* Glow effect circle */}
          {displayExpression === "happy" && (
            <circle
              cx="36"
              cy="36"
              r="30"
              fill="none"
              stroke={getAccentColor()}
              strokeWidth="2"
              opacity="0.3"
              className="animate-ping"
            />
          )}
        </svg>

        {/* Ambient glow */}
        <div
          className="absolute inset-0 rounded-full blur-xl transition-all duration-500 -z-10"
          style={{
            background: `radial-gradient(circle, ${getGlowColor()} 0%, transparent 70%)`,
          }}
        />
      </div>

      {/* Status indicator */}
      <div className={cn(
        "text-[9px] mt-2 font-light tracking-widest uppercase transition-all duration-300 text-center max-w-[160px]",
        displayExpression === "happy" ? "text-lime-400" :
        displayExpression === "sad" ? "text-red-500" :
        displayExpression === "sleeping" ? "text-zinc-600" :
        liquidationRegime === 'high-risk' ? "text-zinc-400" :
        liquidationRegime === 'low-risk' ? "text-zinc-400" :
        "text-zinc-500"
      )}>
        {displayExpression === "sleeping" && (blockReason || "Paused")}
        {displayExpression === "happy" && !isBlocked && "Profit"}
        {displayExpression === "sad" && !isBlocked && "Loss"}
        {displayExpression === "thinking" && !isBlocked && "Analyzing"}
        {displayExpression === "neutral" && !isBlocked && liquidationRegime && (
          <div className="flex flex-col gap-0.5">
            <div className="text-zinc-600">{currentHour || 'Now'}</div>
            <div className={cn(
              "font-medium tracking-wider",
              liquidationRegime === 'high-risk' && "text-zinc-300",
              liquidationRegime === 'low-risk' && "text-zinc-500",
              liquidationRegime === 'mixed' && "text-zinc-400"
            )}>
              {liquidationRegime === 'high-risk' && 'Active'}
              {liquidationRegime === 'low-risk' && 'Quiet'}
              {liquidationRegime === 'mixed' && 'Mixed'}
            </div>
          </div>
        )}
        {displayExpression === "neutral" && !isBlocked && !liquidationRegime && "Online"}
      </div>
    </div>
  );
}
