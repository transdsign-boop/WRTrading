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
  const [status, setStatus] = useState<"neutral" | "happy" | "sad" | "sleeping">("neutral");
  const [ping, setPing] = useState(false);
  const prevCountRef = useRef(closedPositionsCount);

  const displayStatus = isBlocked ? "sleeping" : status;

  // React to new trades
  useEffect(() => {
    if (closedPositionsCount > prevCountRef.current && lastClosedPosition) {
      const pnl = parseFloat(lastClosedPosition.realizedPnl || "0");
      setPing(true);
      setTimeout(() => setPing(false), 1000);

      if (pnl > 0) {
        setStatus("happy");
        setTimeout(() => setStatus("neutral"), 3000);
      } else if (pnl < 0) {
        setStatus("sad");
        setTimeout(() => setStatus("neutral"), 3000);
      }
    }
    prevCountRef.current = closedPositionsCount;
  }, [closedPositionsCount, lastClosedPosition]);

  const getColor = () => {
    switch (displayStatus) {
      case "happy": return "bg-lime-400";
      case "sad": return "bg-red-500";
      case "sleeping": return "bg-zinc-600";
      default: return "bg-cyan-400";
    }
  };

  const getGlowColor = () => {
    switch (displayStatus) {
      case "happy": return "bg-lime-400/40";
      case "sad": return "bg-red-500/40";
      case "sleeping": return "bg-zinc-600/20";
      default: return "bg-cyan-400/40";
    }
  };

  const getRingColor = () => {
    switch (displayStatus) {
      case "happy": return "border-lime-400/30";
      case "sad": return "border-red-500/30";
      case "sleeping": return "border-zinc-600/20";
      default: return "border-cyan-400/30";
    }
  };

  return (
    <div className="flex flex-col items-center justify-center">
      {/* Pulse indicator */}
      <div className="relative w-20 h-20 md:w-24 md:h-24 flex items-center justify-center">
        {/* Outer ripple rings - only when active */}
        {displayStatus !== "sleeping" && (
          <>
            <div className={cn(
              "absolute inset-0 rounded-full border-2 animate-ping-slow opacity-30",
              getRingColor()
            )} />
            <div className={cn(
              "absolute inset-2 rounded-full border animate-ping-slower opacity-20",
              getRingColor()
            )} />
          </>
        )}

        {/* Middle glow */}
        <div className={cn(
          "absolute w-12 h-12 md:w-14 md:h-14 rounded-full blur-xl transition-all duration-500",
          getGlowColor(),
          displayStatus === "sleeping" && "opacity-30"
        )} />

        {/* Core pulse */}
        <div className={cn(
          "relative w-4 h-4 md:w-5 md:h-5 rounded-full transition-all duration-300",
          getColor(),
          displayStatus !== "sleeping" && "animate-pulse-glow",
          ping && "scale-150"
        )}>
          {/* Inner bright spot */}
          <div className="absolute inset-1 rounded-full bg-white/60" />
        </div>

        {/* Trade ping effect */}
        {ping && (
          <div className={cn(
            "absolute w-4 h-4 md:w-5 md:h-5 rounded-full animate-ping",
            getColor()
          )} />
        )}
      </div>

      {/* Status text */}
      <div className={cn(
        "text-[9px] mt-2 font-light tracking-widest uppercase text-center",
        displayStatus === "happy" ? "text-lime-400" :
        displayStatus === "sad" ? "text-red-500" :
        displayStatus === "sleeping" ? "text-zinc-600" :
        "text-cyan-400"
      )}>
        {displayStatus === "sleeping" && (blockReason || "Paused")}
        {displayStatus === "happy" && "Profit"}
        {displayStatus === "sad" && "Loss"}
        {displayStatus === "neutral" && !isBlocked && liquidationRegime && (
          <div className="flex flex-col gap-0.5">
            <div className="text-zinc-600">{currentHour || 'Now'}</div>
            <div className={cn(
              "font-medium tracking-wider",
              liquidationRegime === 'high-risk' && "text-orange-400",
              liquidationRegime === 'low-risk' && "text-cyan-400",
              liquidationRegime === 'mixed' && "text-zinc-400"
            )}>
              {liquidationRegime === 'high-risk' && 'Active'}
              {liquidationRegime === 'low-risk' && 'Quiet'}
              {liquidationRegime === 'mixed' && 'Mixed'}
            </div>
          </div>
        )}
        {displayStatus === "neutral" && !isBlocked && !liquidationRegime && "Online"}
      </div>
    </div>
  );
}
