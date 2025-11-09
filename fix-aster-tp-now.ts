import { storage } from './server/storage';
import { AsterClient } from './server/aster-client';
import { OrderExecutor } from './server/trading/order-executor';

async function fixAsterTP() {
  const credentialId = '407cb931-6376-477b-aa39-0a9f63aff0a6'; // MPI3
  const symbol = 'ASTERUSDT';

  console.log('🔧 Fixing ASTERUSDT TP/SL for MPI3...\n');

  // Get credentials
  const credential = await storage.getApiCredential(credentialId);
  if (!credential) {
    console.log('❌ Credential not found');
    return;
  }

  const asterClient = new AsterClient({
    apiKey: credential.apiKey,
    apiSecret: credential.apiSecret,
  });

  // Get position from DB
  const positions = await storage.getOpenPositions(credentialId);
  const position = positions.find(p => p.symbol === symbol);

  if (!position) {
    console.log('❌ No open ASTERUSDT position found');
    return;
  }

  console.log('Current DB Position:');
  console.log('  Entry Price:', position.entryPrice);
  console.log('  Size:', position.currentSize);
  console.log('  TP Price:', position.takeProfitPrice);
  console.log('  SL Price:', position.stopLossPrice);
  console.log('');

  // Get LIVE position from exchange
  const livePositions = await asterClient.getPositions(false);
  const livePosition = livePositions.find(p => p.symbol === symbol);

  if (!livePosition) {
    console.log('❌ Position not found on exchange');
    return;
  }

  const liveEntryPrice = parseFloat(livePosition.entryPrice);
  const livePositionSize = Math.abs(parseFloat(livePosition.positionAmt));

  console.log('LIVE Exchange Position:');
  console.log('  Entry Price:', liveEntryPrice);
  console.log('  Size:', livePositionSize);
  console.log('');

  // Get strategy config
  const config = await storage.getAssetStrategyConfig(symbol, credentialId);
  if (!config) {
    console.log('❌ No strategy config found');
    return;
  }

  const tpPercent = parseFloat(config.takeProfitPercent);
  const slPercent = parseFloat(config.stopLossPercent);

  console.log('Strategy Config:');
  console.log('  TP %:', tpPercent);
  console.log('  SL %:', slPercent);
  console.log('');

  // Calculate correct TP/SL
  const side = position.side as 'LONG' | 'SHORT';
  let newTakeProfitPrice: number;
  let newStopLossPrice: number;

  if (side === 'LONG') {
    newTakeProfitPrice = liveEntryPrice * (1 + tpPercent / 100);
    newStopLossPrice = liveEntryPrice * (1 - slPercent / 100);
  } else {
    newTakeProfitPrice = liveEntryPrice * (1 - tpPercent / 100);
    newStopLossPrice = liveEntryPrice * (1 + slPercent / 100);
  }

  console.log('New TP/SL Prices:');
  console.log('  New TP Price:', newTakeProfitPrice.toFixed(8), `(+${tpPercent}%)`);
  console.log('  New SL Price:', newStopLossPrice.toFixed(8), `(-${slPercent}%)`);
  console.log('');

  // Initialize order executor
  const orderExecutor = new OrderExecutor();
  await orderExecutor.setAsterClient(asterClient, credentialId);

  console.log('🔄 Canceling old TP/SL orders and placing new ones...');

  // Place new TP/SL orders
  const result = await orderExecutor.cleanupAndPlaceTpSlOrders(
    symbol,
    side,
    livePositionSize,
    newTakeProfitPrice,
    newStopLossPrice
  );

  console.log('✅ New orders placed:');
  console.log('  TP Order ID:', result.takeProfitOrderId);
  console.log('  SL Order ID:', result.stopLossOrderId);
  console.log('');

  // Update DB
  await storage.updatePosition(position.id, {
    entryPrice: liveEntryPrice.toString(),
    currentSize: livePositionSize.toString(),
    takeProfitPrice: newTakeProfitPrice.toString(),
    stopLossPrice: newStopLossPrice.toString(),
    takeProfitOrderId: result.takeProfitOrderId,
    stopLossOrderId: result.stopLossOrderId,
  });

  console.log('✅ Database updated');

  // Verify
  const orders = await asterClient.getOpenOrders(symbol);
  console.log('\n📊 Current orders on exchange:');
  for (const order of orders) {
    if (order.type === 'LIMIT' || order.type === 'STOP_MARKET') {
      const price = parseFloat(order.stopPrice || order.price);
      const pct = Math.abs(((price - liveEntryPrice) / liveEntryPrice) * 100);
      console.log(`  ${order.type} ${order.side} ${order.origQty} @ ${price} (${pct.toFixed(2)}% from entry)`);
    }
  }
}

fixAsterTP().catch(console.error);
