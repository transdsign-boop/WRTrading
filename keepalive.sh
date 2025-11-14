#!/bin/bash

# Keepalive script for the trading bot server
# This script continuously monitors and restarts the server if it crashes

LOG_FILE="/tmp/keepalive.log"
SERVER_LOG="/tmp/server.log"
MAX_RESTARTS=10
RESTART_COUNT=0
RESTART_WINDOW=3600 # 1 hour in seconds
WINDOW_START=$(date +%s)

log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" | tee -a "$LOG_FILE"
}

reset_restart_counter() {
    local current_time=$(date +%s)
    local time_diff=$((current_time - WINDOW_START))

    # Reset counter if we've passed the restart window
    if [ $time_diff -gt $RESTART_WINDOW ]; then
        log "Restart window expired, resetting counter"
        RESTART_COUNT=0
        WINDOW_START=$current_time
    fi
}

start_server() {
    log "Starting server..."
    cd /home/runner/workspace

    # Start server in background and capture PID
    npm run dev > "$SERVER_LOG" 2>&1 &
    SERVER_PID=$!

    log "Server started with PID: $SERVER_PID"
    echo $SERVER_PID > /tmp/server.pid
}

stop_server() {
    if [ -f /tmp/server.pid ]; then
        local pid=$(cat /tmp/server.pid)
        log "Stopping server (PID: $pid)..."
        kill -TERM $pid 2>/dev/null || kill -KILL $pid 2>/dev/null
        rm -f /tmp/server.pid
    fi
}

check_server() {
    if [ -f /tmp/server.pid ]; then
        local pid=$(cat /tmp/server.pid)
        if ps -p $pid > /dev/null 2>&1; then
            return 0 # Server is running
        fi
    fi
    return 1 # Server is not running
}

# Trap exit signals
trap "log 'Keepalive script stopping...'; stop_server; exit 0" SIGINT SIGTERM

log "=== Keepalive script started ==="
log "This script will monitor and restart the server if it crashes"
log "Press Ctrl+C to stop"

# Initial start
start_server
sleep 5

# Main monitoring loop
while true; do
    reset_restart_counter

    if ! check_server; then
        log "⚠️  Server process not found!"

        RESTART_COUNT=$((RESTART_COUNT + 1))

        if [ $RESTART_COUNT -gt $MAX_RESTARTS ]; then
            log "❌ Maximum restart attempts ($MAX_RESTARTS) reached in the last hour"
            log "Server is crashing too frequently. Please investigate the logs."
            log "Stopping keepalive script."
            exit 1
        fi

        log "🔄 Attempting restart ($RESTART_COUNT/$MAX_RESTARTS)..."
        start_server

        # Wait longer between restarts to avoid rapid restart loops
        sleep 10
    fi

    # Check every 10 seconds
    sleep 10
done
