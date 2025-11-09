import { storage } from './server/storage';

async function checkAsterTP() {
  const credentialId = '407cb931-6376-477b-aa39-0a9f63aff0a6'; // MPI3
  const symbol = 'ASTERUSDT';

  const config = await storage.getAssetStrategyConfig(symbol, credentialId);

  if (config) {
    console.log('ASTERUSDT Strategy Config for MPI3:');
    console.log('  TP %:', config.takeProfitPercent);
    console.log('  SL %:', config.stopLossPercent);
    console.log('  Enabled:', config.enabled);
    console.log('  Leverage:', config.leverage);
    console.log('  Base Position Size %:', config.basePositionSizePercent);
  } else {
    console.log('No config found for', symbol, 'on MPI3');
  }
}

checkAsterTP().catch(console.error);
