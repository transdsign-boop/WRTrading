import { useQuery } from "@tanstack/react-query";
import { useCredentialContext } from "@/lib/credential-context";
import { Shield, AlertTriangle, XCircle, TrendingDown, DollarSign, Activity } from "lucide-react";

interface DrawdownStatus {
  dailyDrawdownPercent: number;
  maxDrawdownPercent: number;
  dailyDrawdownLimit: number;
  maxDrawdownLimit: number;
  currentEquity: number;
  startOfDayEquity: number;
  peakEquity: number;
  marginUsedPercent: number;
  notionalMultiple: number;
  isWarning: boolean;
  isCritical: boolean;
  status: "safe" | "warning" | "critical" | "no_credential";
}

function DrawdownGauge({ label, current, limit, unit = "%" }: { label: string; current: number; limit: number; unit?: string }) {
  const percent = limit > 0 ? Math.min((current / limit) * 100, 100) : 0;
  const isWarning = percent >= 80;
  const isCritical = percent >= 95;

  let barColor = "bg-emerald-500";
  if (isCritical) barColor = "bg-red-500";
  else if (isWarning) barColor = "bg-amber-500";

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-zinc-400">{label}</span>
        <span className={`font-mono ${isCritical ? "text-red-400" : isWarning ? "text-amber-400" : "text-zinc-300"}`}>
          {current.toFixed(2)}{unit} / {limit}{unit}
        </span>
      </div>
      <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ${barColor}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

export function CompliancePanel() {
  const { selectedCredentialId, selectedCredential } = useCredentialContext();

  const { data: compliance } = useQuery<DrawdownStatus>({
    queryKey: ["compliance", selectedCredentialId],
    queryFn: async () => {
      const params = selectedCredentialId ? `?credentialId=${selectedCredentialId}` : "";
      const res = await fetch(`/api/trading/compliance${params}`);
      if (!res.ok) throw new Error("Failed to fetch compliance");
      return res.json();
    },
    refetchInterval: 10000,
    enabled: !!selectedCredentialId,
  });

  if (!compliance || compliance.status === "no_credential") {
    return (
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
        <div className="flex items-center gap-2 text-zinc-500">
          <Shield className="w-4 h-4" />
          <span className="text-sm">No credential selected</span>
        </div>
      </div>
    );
  }

  const StatusIcon = compliance.isCritical ? XCircle : compliance.isWarning ? AlertTriangle : Shield;
  const statusColor = compliance.isCritical ? "text-red-400" : compliance.isWarning ? "text-amber-400" : "text-emerald-400";
  const statusBg = compliance.isCritical ? "border-red-500/30 bg-red-950/20" : compliance.isWarning ? "border-amber-500/30 bg-amber-950/20" : "border-emerald-500/30 bg-emerald-950/20";
  const challengeType = selectedCredential?.challengeType || "2-step";

  const todayPnl = compliance.currentEquity - compliance.startOfDayEquity;
  const todayPnlPercent = compliance.startOfDayEquity > 0
    ? ((todayPnl / compliance.startOfDayEquity) * 100)
    : 0;

  return (
    <div className={`rounded-xl border ${statusBg} p-4 space-y-4`}>
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <StatusIcon className={`w-4 h-4 ${statusColor}`} />
          <span className="text-sm font-medium text-zinc-200">HyroTrader Compliance</span>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-amber-400 uppercase">
            {challengeType}
          </span>
        </div>
        <span className={`text-xs font-mono uppercase tracking-wider ${statusColor}`}>
          {compliance.status}
        </span>
      </div>

      {/* Drawdown Gauges */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <DrawdownGauge
          label="Daily Drawdown"
          current={compliance.dailyDrawdownPercent}
          limit={compliance.dailyDrawdownLimit}
        />
        <DrawdownGauge
          label="Max Drawdown"
          current={compliance.maxDrawdownPercent}
          limit={compliance.maxDrawdownLimit}
        />
      </div>

      {/* Metrics Row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1 text-[10px] text-zinc-500 uppercase tracking-wider">
            <DollarSign className="w-3 h-3" />
            Equity
          </div>
          <div className="text-sm font-mono text-zinc-200">
            ${compliance.currentEquity.toFixed(2)}
          </div>
        </div>

        <div className="space-y-0.5">
          <div className="flex items-center gap-1 text-[10px] text-zinc-500 uppercase tracking-wider">
            <TrendingDown className="w-3 h-3" />
            Today P&L
          </div>
          <div className={`text-sm font-mono ${todayPnl >= 0 ? "text-emerald-400" : "text-red-400"}`}>
            {todayPnl >= 0 ? "+" : ""}{todayPnl.toFixed(2)} ({todayPnlPercent.toFixed(2)}%)
          </div>
        </div>

        <div className="space-y-0.5">
          <div className="flex items-center gap-1 text-[10px] text-zinc-500 uppercase tracking-wider">
            Margin Used
          </div>
          <div className={`text-sm font-mono ${compliance.marginUsedPercent > 25 ? "text-red-400" : "text-zinc-200"}`}>
            {compliance.marginUsedPercent.toFixed(1)}%
          </div>
        </div>

        <div className="space-y-0.5">
          <div className="flex items-center gap-1 text-[10px] text-zinc-500 uppercase tracking-wider">
            <Activity className="w-3 h-3" />
            Notional
          </div>
          <div className={`text-sm font-mono ${compliance.notionalMultiple > 2 ? "text-red-400" : "text-zinc-200"}`}>
            {compliance.notionalMultiple.toFixed(2)}x
          </div>
        </div>
      </div>
    </div>
  );
}
