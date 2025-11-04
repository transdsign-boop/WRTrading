import { ConnectionStatus } from "../ConnectionStatus";

export default function ConnectionStatusExample() {
  return (
    <div className="p-4 space-y-4">
      <ConnectionStatus isConnected={true} />
      <ConnectionStatus isConnected={false} />
    </div>
  );
}
