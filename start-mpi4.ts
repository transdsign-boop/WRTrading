import { TradingEngineManager } from './server/trading/trading-engine-manager';

async function startMPI4() {
  console.log('🚀 Manually initializing MPI4 trading engine...\n');

  const manager = new TradingEngineManager();
  const mpi4Id = 'e8572b14-356e-4fb5-9ee6-6f4a7c460b73';

  try {
    // Initialize the engine
    await manager.initializeEngine(mpi4Id);
    console.log('\n✅ MPI4 engine initialized and started successfully');
  } catch (error: any) {
    console.error('\n❌ Failed to initialize MPI4:', error.message);
    console.error('Stack:', error.stack);
  }
}

startMPI4().catch(console.error);
