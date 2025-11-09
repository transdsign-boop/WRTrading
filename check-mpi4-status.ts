import { storage } from './server/storage';
import { AsterClient } from './server/aster-client';

async function checkMPI4() {
  // Find MPI4 credential
  const credentials = await storage.getApiCredentials();
  const mpi4 = credentials.find(c => c.name === 'MPI4');

  if (!mpi4) {
    console.log('❌ MPI4 credential not found');
    console.log('\nAvailable credentials:');
    for (const cred of credentials) {
      console.log(`  - ${cred.name} (${cred.id})`);
    }
    return;
  }

  console.log('📋 MPI4 Credential:');
  console.log('  ID:', mpi4.id);
  console.log('  Name:', mpi4.name);
  console.log('  Active:', mpi4.isActive);
  console.log('');

  // Check trading config
  const tradingConfig = await storage.getTradingConfig(mpi4.id);
  console.log('⚙️  Trading Config:');
  console.log('  Enabled:', tradingConfig?.enabled);
  console.log('  Hedge Mode:', tradingConfig?.hedgeModeEnabled);
  console.log('  Max Open Positions:', tradingConfig?.maxOpenPositions);
  console.log('  Max Position Size %:', tradingConfig?.maxPositionSizePercent);
  console.log('  Cooldown Minutes:', tradingConfig?.cooldownMinutes);
  console.log('');

  // Check strategy configs
  const strategyConfigs = await storage.getAssetStrategyConfigs(mpi4.id);
  console.log('📊 Strategy Configs:');
  console.log(`  Total: ${strategyConfigs.length}`);
  const enabled = strategyConfigs.filter(c => c.enabled);
  console.log(`  Enabled: ${enabled.length}`);
  if (enabled.length > 0) {
    console.log('\n  Enabled symbols:');
    for (const config of enabled) {
      console.log(`    - ${config.symbol}: ${config.leverage}X leverage, TP: ${config.takeProfitPercent}%, SL: ${config.stopLossPercent}%`);
    }
  }
  console.log('');

  // Try to connect to exchange
  try {
    const client = new AsterClient({
      apiKey: mpi4.apiKey,
      apiSecret: mpi4.apiSecret,
    });

    console.log('🔌 Testing connection to Aster DEX...');
    const account = await client.getAccountInfo();
    console.log('  ✅ Connection successful');
    console.log('  Available Balance:', account.availableBalance, 'USDT');
    console.log('  Total Margin Balance:', account.totalMarginBalance, 'USDT');
    console.log('  Unrealized PnL:', account.totalUnrealizedProfit, 'USDT');
    console.log('');

    // Check positions
    const positions = await client.getPositions(false);
    const openPositions = positions.filter(p => parseFloat(p.positionAmt) !== 0);
    console.log('📈 Open Positions on Exchange:', openPositions.length);
    if (openPositions.length > 0) {
      for (const pos of openPositions) {
        console.log(`  - ${pos.symbol}: ${pos.positionAmt} @ ${pos.entryPrice} (PnL: ${pos.unRealizedProfit})`);
      }
    }
  } catch (error: any) {
    console.log('  ❌ Connection failed:', error.message);
  }

  // Check recent errors
  const { db } = await import('./server/db');
  const { sql } = await import('drizzle-orm');

  const errorResult = await db.execute(sql`
    SELECT
      category,
      message,
      details,
      timestamp
    FROM error_logs
    WHERE timestamp > NOW() - INTERVAL '24 hours'
    ORDER BY timestamp DESC
    LIMIT 10
  `);

  if (errorResult.rows.length > 0) {
    console.log('\n⚠️  Recent Errors (last 24h):');
    for (const error of errorResult.rows) {
      console.log(`  [${error.timestamp}] ${error.category}: ${error.message}`);
    }
  }
}

checkMPI4().catch(console.error);
