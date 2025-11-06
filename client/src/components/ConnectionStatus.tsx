import { Wifi, WifiOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";

interface ConnectionStatusProps {
  isConnected: boolean;
}

export function ConnectionStatus({ isConnected }: ConnectionStatusProps) {
  return (
    <Badge
      variant={isConnected ? "default" : "secondary"}
      className="gap-1.5"
      data-testid="badge-connection-status"
    >
      {isConnected ? (
        <>
          <div className="h-2 w-2 rounded-full bg-green-500 animate-pulse connection-indicator" />
          <Wifi className="h-3 w-3" />
          <span className="text-xs font-medium">Connected</span>
        </>
      ) : (
        <>
          <WifiOff className="h-3 w-3" />
          <span className="text-xs font-medium">Disconnected</span>
        </>
      )}
    </Badge>
  );
}
