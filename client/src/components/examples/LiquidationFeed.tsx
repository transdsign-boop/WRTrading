import { LiquidationFeed } from "../LiquidationFeed";

const mockEvents = [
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
  {
    id: "3",
    pair: "SOL/USDT",
    side: "long",
    amount: "350.0",
    price: "97.80",
    timestamp: new Date(Date.now() - 1000 * 120),
  },
];

export default function LiquidationFeedExample() {
  return (
    <div className="max-w-md mx-auto p-4">
      <LiquidationFeed events={mockEvents} />
    </div>
  );
}
