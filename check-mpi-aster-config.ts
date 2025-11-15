import { storage } from './server/storage';

async function checkMPIAsterConfig() {
  // Find MPI credential
  const credentials = await storage.getApiCredentials();
  const mpi = credentials.find(c => c.name === 'MPI' || c.name === 'MPI1');

  if (!mpi) {
    console.log('❌ MPI credential not found');
    return;
  }

  console.log('📋 MPI Account:', mpi.name);
  console.log('');

  // Get trading config
  const tradingConfig = await storage.getTradingConfig(mpi.id);
  if (tradingConfig) {
    console.log('⚙️  Global Trading Config:');
    console.log('  Enabled:', tradingConfig.enabled);
    console.log('  Max Concurrent Positions:', tradingConfig.maxConcurrentPositions);
    console.log('  Max Capital Per Asset %:', tradingConfig.maxCapitalPerAssetPercent);
    console.log('  Initial Balance:', tradingConfig.initialBalance);
    console.log('');
  }

  // Get ASTER strategy config
  const strategyConfigs = await storage.getAssetStrategyConfigs(mpi.id);
  const asterConfig = strategyConfigs.find(c => c.symbol === 'ASTERUSDT');

  if (asterConfig) {
    console.log('🌟 ASTER Strategy Config:');
    console.log('  Enabled:', asterConfig.enabled);
    console.log('  Base Position Size %:', asterConfig.basePositionSizePercent);
    console.log('  Max Position Size %:', asterConfig.maxPositionSizePercent);
    console.log('  DCA Multiplier:', asterConfig.dcaMultiplier);
    console.log('  Leverage:', asterConfig.leverage);
    console.log('  Margin Type:', asterConfig.marginType);
    console.log('  Take Profit %:', asterConfig.takeProfitPercent);
    console.log('  Stop Loss %:', asterConfig.stopLossPercent);
    console.log('  Min Liquidation Percentile:', asterConfig.minLiquidationPercentile);
    console.log('  Cooldown Seconds:', asterConfig.cooldownSeconds);
    console.log('');

    // Calculate what the position size should be
    const availableBalance = 582.02; // From previous query
    const totalMarginBalance = 7924.08; // From previous query
    const basePositionSizePercent = parseFloat(asterConfig.basePositionSizePercent || '0');

    console.log('📊 Expected Position Sizes:');
    console.log('  Based on Available Balance (' + availableBalance + ' USDT):');
    console.log('    ' + basePositionSizePercent + '% would be:', (availableBalance * basePositionSizePercent / 100).toFixed(2), 'USDT');
    console.log('  Based on Total Margin Balance (' + totalMarginBalance + ' USDT):');
    console.log('    ' + basePositionSizePercent + '% would be:', (totalMarginBalance * basePositionSizePercent / 100).toFixed(2), 'USDT');
    console.log('');
    console.log('  Actual trade was: 73.99 USDT');
  } else {
    console.log('❌ ASTER strategy config not found');
    console.log('\nAvailable configs:');
    for (const config of strategyConfigs.filter(c => c.enabled)) {
      console.log(`  - ${config.symbol}: ${config.basePositionSizePercent}% base position`);
    }
  }
}

checkMPIAsterConfig().catch(console.error);
