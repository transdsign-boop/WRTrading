#!/bin/bash

echo "🛑 Stopping any existing processes..."
killall -9 node npm tsx 2>/dev/null
fuser -k 5000/tcp 2>/dev/null
sleep 2

# Stop PM2 if running
pm2 delete all 2>/dev/null
pm2 kill 2>/dev/null
sleep 1

echo "🚀 Starting trading bot with PM2..."
pm2 start ecosystem.config.cjs

echo ""
echo "✅ Trading bot started with PM2"
echo ""
echo "Useful PM2 commands:"
echo "  pm2 status     - Check status"
echo "  pm2 logs       - View logs"
echo "  pm2 monit      - Monitor in real-time"
echo "  pm2 restart trading-bot - Restart the bot"
echo ""
echo "Logs are saved to:"
echo "  /tmp/trading-bot-out.log"
echo "  /tmp/trading-bot-error.log"
