# Server Keepalive and Health Monitoring

This document explains the high-availability features added to keep your trading bot running 24/7.

## Features

### 1. WebSocket Auto-Reconnection
The WebSocket connection to Aster DEX now automatically reconnects if it gets disconnected:
- **Exponential backoff**: Starts with 1 second delay, doubles each attempt, max 60 seconds
- **Unlimited retries**: Will keep trying to reconnect indefinitely
- **Automatic recovery**: Resumes trading immediately after reconnection

### 2. Health Monitoring
Continuous health checks monitor critical components:

#### WebSocket Health
- Checks every 30 seconds
- Automatically reconnects if connection is lost
- Logs all connection issues

#### Trading Engine Health
- Checks every 60 seconds
- Ensures at least one engine is running
- Alerts if all engines stop

#### Health Endpoint
View health status at: `GET /api/health`

Returns:
```json
{
  "status": "ok",
  "timestamp": "2025-11-14T15:30:00.000Z",
  "uptime": 3600,
  "healthChecks": {
    "liquidation-websocket": {
      "healthy": true,
      "failures": 0,
      "lastCheck": "2025-11-14T15:30:00.000Z"
    },
    "trading-engines": {
      "healthy": true,
      "failures": 0,
      "lastCheck": "2025-11-14T15:30:00.000Z"
    }
  }
}
```

### 3. Process Keepalive Script
A bash script that continuously monitors and restarts the server if it crashes.

#### Usage:
```bash
# Start the keepalive script
./keepalive.sh

# It will:
# - Start the server automatically
# - Monitor it every 10 seconds
# - Restart if it crashes
# - Stop trying after 10 crashes in 1 hour
```

#### Logs:
- Main log: `/tmp/keepalive.log`
- Server log: `/tmp/server.log`
- Server PID: `/tmp/server.pid`

#### Stop the keepalive:
Press `Ctrl+C` - it will gracefully stop the server and exit.

## How It Works

### Normal Operation
1. Server starts → Engines initialize → WebSocket connects → Trading begins
2. Health monitor checks WebSocket every 30s and engines every 60s
3. All systems report healthy status

### WebSocket Disconnection
1. Health monitor detects WebSocket is closed
2. After 2 failed checks (60 seconds), triggers reconnection
3. WebSocket reconnects automatically with exponential backoff
4. Trading resumes immediately

### Server Crash
1. Keepalive script detects process is gone
2. Waits 10 seconds
3. Restarts the server
4. Health monitoring resumes
5. WebSocket reconnects
6. Trading resumes

### Protection Against Crash Loops
- Tracks restart attempts in a 1-hour window
- Stops after 10 restarts to prevent infinite loops
- Allows investigation of persistent issues

## Monitoring

### Check if keepalive is running:
```bash
ps aux | grep keepalive.sh
```

### Check if server is running:
```bash
ps aux | grep "npm run dev"
# or
cat /tmp/server.pid
```

### View logs:
```bash
# Keepalive logs
tail -f /tmp/keepalive.log

# Server logs
tail -f /tmp/server.log
```

### Check health via API:
```bash
curl http://localhost:5000/api/health
```

## Best Practices

1. **Run keepalive in a tmux/screen session** for persistence:
   ```bash
   tmux new -s trading-bot
   ./keepalive.sh
   # Detach with Ctrl+B then D
   ```

2. **Monitor health regularly**:
   ```bash
   watch -n 30 'curl -s http://localhost:5000/api/health | jq'
   ```

3. **Check logs periodically** for warnings or errors

4. **Set up alerts** for critical health failures (optional)

## Troubleshooting

### WebSocket keeps disconnecting
- Check network connectivity
- Verify Aster DEX status
- Review `/tmp/server.log` for errors

### Server keeps crashing
- Check `/tmp/server.log` for error messages
- Review database connection
- Ensure sufficient system resources

### Keepalive stops after 10 restarts
- Investigate root cause in logs
- Fix the issue
- Restart keepalive script

## Configuration

### Modify health check intervals
Edit `server/trading/trading-engine-manager.ts`:
```typescript
healthMonitor.register("liquidation-websocket", ..., {
  interval: 30000, // 30 seconds (change this)
  maxFailures: 2,  // failures before action
  ...
});
```

### Modify keepalive behavior
Edit `keepalive.sh`:
```bash
MAX_RESTARTS=10        # Max restarts per hour
RESTART_WINDOW=3600    # Time window (seconds)
```

### Modify WebSocket reconnection
Edit `server/aster-client.ts`:
```typescript
const MAX_RECONNECT_DELAY = 60000;      // Max 60s (change this)
const INITIAL_RECONNECT_DELAY = 1000;   // Start with 1s
```
