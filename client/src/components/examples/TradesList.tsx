import { TradesList } from "../TradesList";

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
  {
    id: "3",
    pair: "SOL/USDT",
    side: "buy" as const,
    amount: "45.0",
    price: "98.50",
    pnl: "127.00",
    status: "completed",
    executedAt: new Date(Date.now() - 1000 * 60 * 32),
  },
];

export default function TradesListExample() {
  return (
    <div className="max-w-2xl mx-auto p-4">
      <TradesList trades={mockTrades} />
    </div>
  );
}
