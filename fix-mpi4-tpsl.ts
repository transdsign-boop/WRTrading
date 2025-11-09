import { storage } from './server/storage';
import { AsterClient } from './server/aster-client';
import { OrderExecutor } from './server/trading/order-executor';

async function fixMPI4TPSL() {
  const credentialId = 'e8572b14-356e-4fb5-9ee6-6f4a7c460b73'; // MPI4

  console.log('🔧 Checking and fixing TP/SL orders for MPI4...\n');

  // Get credential
  const credential = await storage.getApiCredential(credentialId);
  if (!credential) {
    console.log('❌ Credential not found');
    return;
  }

  const asterClient = new AsterClient({
    apiKey: credential.apiKey,
    apiSecret: credential.apiSecret,
  });

  const orderExecutor = new OrderExecutor();
  await orderExecutor.setAsterClient(asterClient, credentialId);

  // Get all open positions
  const positions = await storage.getOpenPositions(credentialId);

  console.log(`Found ${positions.length} open positions in database\n`);

  for (const position of positions) {
    console.log(`\n🔍 Checking ${position.symbol} ${position.side}...`);
    console.log(`   Entry: ${position.entryPrice}, Size: ${position.currentSize}`);
    console.log(`   TP: ${position.takeProfitPrice}, SL: ${position.stopLossPrice}`);

    // Check if orders exist
    const orders = await asterClient.getOpenOrders(position.symbol);
    const tpOrders = orders.filter(o =>
      (o.type === 'TAKE_PROFIT' || o.type === 'LIMIT') &&
      (o.positionSide === position.side || !o.positionSide)
    );
    const slOrders = orders.filter(o =>
      (o.type === 'STOP_MARKET' || o.type === 'STOP') &&
      (o.positionSide === position.side || !o.positionSide)
    );

    console.log(`   Existing TP orders: ${tpOrders.length}`);
    console.log(`   Existing SL orders: ${slOrders.length}`);

    if (tpOrders.length === 1 && slOrders.length === 1) {
      console.log(`   ✅ TP/SL orders already exist`);
      continue;
    }

    console.log(`   ⚠️  Missing TP/SL orders, placing now...`);

    // Place TP/SL orders
    const result = await orderExecutor.cleanupAndPlaceTpSlOrders(
      position.symbol,
      position.side as 'LONG' | 'SHORT',
      parseFloat(position.currentSize),
      parseFloat(position.takeProfitPrice),
      parseFloat(position.stopLossPrice)
    );

    // Update database
    await storage.updatePosition(position.id, {
      takeProfitOrderId: result.takeProfitOrderId,
      stopLossOrderId: result.stopLossOrderId,
    });

    console.log(`   ✅ Placed TP order: ${result.takeProfitOrderId}`);
    console.log(`   ✅ Placed SL order: ${result.stopLossOrderId}`);
  }

  console.log('\n✅ All TP/SL orders checked and fixed!');
}

fixMPI4TPSL().catch(console.error);
