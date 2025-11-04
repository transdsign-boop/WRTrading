import { StatsCard } from "@/components/StatsCard";
import { TradesList } from "@/components/TradesList";
import { LiquidationFeed } from "@/components/LiquidationFeed";
import { DollarSign, TrendingUp, Activity, Zap } from "lucide-react";

export default function Dashboard() {
  const mockTrades = [
    {
      id: "1",
      pair: "BTC/USDT",
      side: "buy" as const,
      amount: "0.05",
      price: "42,350.00",
      pnl: "245.50",
      status: "completed",
      executedAt: new Date(Date.now() - 1000 * 60 * 5),
    },
    {
      id: "2",
      pair: "ETH/USDT",
      side: "sell" as const,
      amount: "2.5",
      price: "2,245.80",
      pnl: "-82.30",
      status: "completed",
      executedAt: new Date(Date.now() - 1000 * 60 * 15),
    },
  ];

  const mockLiquidations = [
    {
      id: "1",
      pair: "BTC/USDT",
      side: "long",
      amount: "1.2",
      price: "42,100.00",
      timestamp: new Date(Date.now() - 1000 * 10),
    },
    {
      id: "2",
      pair: "ETH/USDT",
      side: "short",
      amount: "15.8",
      price: "2,230.50",
      timestamp: new Date(Date.now() - 1000 * 45),
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold mb-2">Dashboard</h1>
        <p className="text-muted-foreground">
          Monitor your trading performance and live liquidations
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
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

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <TradesList trades={mockTrades} />
        </div>
        <div className="lg:col-span-1">
          <LiquidationFeed events={mockLiquidations} />
        </div>
      </div>
    </div>
  );
}
