module.exports = {
  apps: [{
    name: 'trading-bot',
    script: 'node_modules/.bin/tsx',
    args: 'server/index.ts',
    cwd: '/home/runner/workspace',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '2G',
    env: {
      NODE_ENV: 'development',
      PORT: 5000
    },
    env_production: {
      NODE_ENV: 'production',
      PORT: 5000
    },
    // Restart on crash
    exp_backoff_restart_delay: 1000,
    // Log configuration
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    error_file: '/tmp/trading-bot-error.log',
    out_file: '/tmp/trading-bot-out.log',
    merge_logs: true,
    // Restart limits
    max_restarts: 50,
    min_uptime: '10s',
    restart_delay: 5000,
  }]
};
