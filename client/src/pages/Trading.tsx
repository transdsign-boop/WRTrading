import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card } from "@/components/ui/card";
import { StrategyConfig } from "@/components/trading/StrategyConfig";
import { ActivePositions } from "@/components/trading/ActivePositions";
import { TradeHistory } from "@/components/trading/TradeHistory";
import { TradingControls } from "@/components/trading/TradingControls";

export default function Trading() {
  const [activeTab, setActiveTab] = useState("strategy");

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Trading System</h1>
          <p className="text-muted-foreground">
            Configure strategies, monitor positions, and manage trades
          </p>
        </div>
        <TradingControls />
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="strategy">Strategy Config</TabsTrigger>
          <TabsTrigger value="positions">Active Positions</TabsTrigger>
          <TabsTrigger value="history">Trade History</TabsTrigger>
        </TabsList>

        <TabsContent value="strategy" className="space-y-4">
          <StrategyConfig />
        </TabsContent>

        <TabsContent value="positions" className="space-y-4">
          <ActivePositions />
        </TabsContent>

        <TabsContent value="history" className="space-y-4">
          <TradeHistory />
        </TabsContent>
      </Tabs>
    </div>
  );
}
