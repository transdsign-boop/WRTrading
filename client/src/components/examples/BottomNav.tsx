import { BottomNav } from "../BottomNav";
import { Route, Switch } from "wouter";

export default function BottomNavExample() {
  return (
    <div className="h-screen flex flex-col">
      <div className="flex-1 p-4 pb-20">
        <Switch>
          <Route path="/" component={() => <div>Dashboard Content</div>} />
          <Route path="/trades" component={() => <div>Trades Content</div>} />
          <Route path="/analytics" component={() => <div>Analytics Content</div>} />
          <Route path="/settings" component={() => <div>Settings Content</div>} />
        </Switch>
      </div>
      <BottomNav />
    </div>
  );
}
