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
echo ""
echo "✅ All processes killed successfully"
echo "👉 Now click the green 'Run' button at the top to start the server"
echo ""
