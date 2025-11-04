import { StatsCard } from "../StatsCard";
import { DollarSign, TrendingUp, Activity, Zap } from "lucide-react";

export default function StatsCardExample() {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 p-4">
      <StatsCard
        title="Total P&L"
        value="$12,450.00"
        change={{ value: "+12.5%", isPositive: true }}
        icon={DollarSign}
      />
      <StatsCard
        title="Win Rate"
        value="68.4%"
        change={{ value: "+2.1%", isPositive: true }}
        icon={TrendingUp}
      />
      <StatsCard
        title="Active Positions"
        value="5"
        icon={Activity}
      />
      <StatsCard
        title="Liquidations"
        value="142"
        change={{ value: "-5.3%", isPositive: false }}
        icon={Zap}
      />
    </div>
  );
}
