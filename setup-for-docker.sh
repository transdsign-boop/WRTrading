#!/bin/bash
# Run this script AFTER downloading from Replit to clean up Replit-specific code
# Usage: chmod +x setup-for-docker.sh && ./setup-for-docker.sh

set -e

echo "🧹 Cleaning up Replit-specific files and code..."

# Remove Replit-specific files
rm -f .replit replit.nix keepalive.sh start-pm2.sh 2>/dev/null || true
echo "✓ Removed Replit config files"

# Remove Replit dependencies from package.json
if command -v node &> /dev/null; then
  node -e "
    const fs = require('fs');
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));

    // Remove Replit devDependencies
    const replitDeps = [
      '@replit/vite-plugin-cartographer',
      '@replit/vite-plugin-dev-banner',
      '@replit/vite-plugin-runtime-error-modal'
    ];
    replitDeps.forEach(dep => delete pkg.devDependencies[dep]);

    // Fix dev script (remove fuser command)
    pkg.scripts.dev = 'NODE_ENV=development tsx server/index.ts';

    fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
    console.log('✓ Cleaned package.json');
  "
else
  echo "⚠️ Node.js not found - please manually remove Replit dependencies from package.json"
fi

# Clean up vite.config.ts
cat > vite.config.ts << 'EOF'
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
  root: path.resolve(import.meta.dirname, "client"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
  },
});
EOF
echo "✓ Cleaned vite.config.ts"

# Remove keep-alive from server/index.ts
if command -v node &> /dev/null; then
  node -e "
    const fs = require('fs');
    let content = fs.readFileSync('server/index.ts', 'utf8');

    // Remove the keep-alive interval block
    content = content.replace(
      /\n    \/\/ Self-ping keep-alive[\s\S]*?console\.log\(\`💓 Keep-alive enabled[^)]+\)\);/,
      ''
    );

    // Clean up the emoji in startup log
    content = content.replace('🚀 Server started at', 'Server started at');

    fs.writeFileSync('server/index.ts', content);
    console.log('✓ Removed keep-alive from server/index.ts');
  "
fi

# Create .env from example if it doesn't exist
if [ ! -f .env ] && [ -f .env.example ]; then
  cp .env.example .env
  echo "✓ Created .env from .env.example (update with your values)"
fi

echo ""
echo "✅ Cleanup complete! Next steps:"
echo ""
echo "1. Edit .env with your API keys"
echo "2. Run: docker compose up -d"
echo "3. Open: http://localhost:5000"
echo ""
echo "For development with Claude Code:"
echo "   docker compose -f docker-compose.dev.yml up -d"
