#!/bin/bash
# Deploy to Fly.io
# Run this from Codespaces after making changes

set -e

echo "🚀 Deploying to Fly.io..."

# Check if flyctl is installed
if ! command -v flyctl &> /dev/null; then
    echo "Installing flyctl..."
    curl -L https://fly.io/install.sh | sh
    export FLYCTL_INSTALL="/home/codespace/.fly"
    export PATH="$FLYCTL_INSTALL/bin:$PATH"
fi

# Deploy
flyctl deploy --remote-only

echo "✅ Deployment complete!"
echo "🔗 App URL: https://wrtrading.fly.dev"
