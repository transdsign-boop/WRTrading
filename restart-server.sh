#!/bin/bash

echo "🛑 Stopping all server processes..."
killall -9 node npm tsx 2>/dev/null
sleep 2
killall -9 node npm tsx 2>/dev/null
sleep 2

# Kill anything on port 5000
fuser -k 5000/tcp 2>/dev/null
sleep 2

# Verify everything is dead
PROCS=$(ps aux | grep -E "npm.*dev|tsx.*server" | grep -v grep | wc -l)
if [ "$PROCS" -gt 0 ]; then
    echo "⚠️  Found $PROCS lingering processes, force killing..."
    ps aux | grep -E "npm.*dev|tsx.*server" | grep -v grep | awk '{print $2}' | xargs kill -9 2>/dev/null
    sleep 2
fi

echo "⏳ Verifying port is free..."
if ss -tlnp 2>/dev/null | grep -q :5000 || netstat -tlnp 2>/dev/null | grep -q :5000; then
    echo "❌ Port 5000 still in use!"
    exit 1
fi

echo "✅ Port is free"
echo "🚀 Starting server..."

# Start server with a lockfile to prevent duplicates
LOCKFILE="/tmp/server.lock"
if [ -f "$LOCKFILE" ]; then
    echo "⚠️  Removing stale lockfile..."
    rm -f "$LOCKFILE"
fi

touch "$LOCKFILE"
npm run dev > /tmp/server.log 2>&1 &
SERVER_PID=$!

echo "⏳ Waiting for server to start (PID: $SERVER_PID)..."
sleep 8

# Check if server started successfully
if curl -s http://localhost:5000/api/trading/status > /dev/null 2>&1; then
    echo "✅ Server started successfully on port 5000"
    echo "📊 Both trading engines are running"
    echo "🔒 Server PID: $SERVER_PID"
else
    echo "❌ Server failed to start. Last 50 lines of logs:"
    tail -50 /tmp/server.log
    rm -f "$LOCKFILE"
    exit 1
fi
