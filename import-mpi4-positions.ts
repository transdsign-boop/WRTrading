import { storage } from './server/storage';
import { AsterClient } from './server/aster-client';

async function importMPI4Positions() {
  const credentialId = 'e8572b14-356e-4fb5-9ee6-6f4a7c460b73'; // MPI4

  console.log('📥 Importing MPI4 positions from exchange...\n');

  // Get credential
  const credential = await storage.getApiCredential(credentialId);
  if (!credential) {
    console.log('❌ Credential not found');
    return;
  }

  // Get exchange positions
  const asterClient = new AsterClient({
    apiKey: credential.apiKey,
    apiSecret: credential.apiSecret,
  });

  const exchangePositions = await asterClient.getPositions(false);
  const openExchangePositions = exchangePositions.filter(p => parseFloat(p.positionAmt) !== 0);

  console.log(`Found ${openExchangePositions.length} open positions on exchange\n`);

  // Get existing DB positions
  const dbPositions = await storage.getOpenPositions(credentialId);
  const dbSymbols = new Set(dbPositions.map(p => `${p.symbol}-${p.side}`));

  // Import missing positions
  for (const pos of openExchangePositions) {
    const positionAmt = parseFloat(pos.positionAmt);
    const side = positionAmt > 0 ? 'LONG' : 'SHORT';
    const key = `${pos.symbol}-${side}`;

    if (dbSymbols.has(key)) {
      console.log(`✓ ${pos.symbol} ${side} already in database, skipping`);
      continue;
    }

    console.log(`📥 Importing ${pos.symbol} ${side}...`);

    const entryPrice = parseFloat(pos.entryPrice);
    const size = Math.abs(positionAmt);
    const leverage = parseFloat(pos.leverage);

    // Get strategy config for TP/SL percentages
    const strategyConfig = await storage.getAssetStrategyConfig(pos.symbol, credentialId);
    const tpPercent = strategyConfig ? parseFloat(strategyConfig.takeProfitPercent) : 2;
    const slPercent = strategyConfig ? parseFloat(strategyConfig.stopLossPercent) : 100;

    // Calculate TP/SL prices
    let takeProfitPrice: number;
    let stopLossPrice: number;

    if (side === 'LONG') {
      takeProfitPrice = entryPrice * (1 + tpPercent / 100);
      stopLossPrice = entryPrice * (1 - slPercent / 100);
    } else {
      takeProfitPrice = entryPrice * (1 - tpPercent / 100);
      stopLossPrice = entryPrice * (1 + slPercent / 100);
    }

    // Create position in database
    await storage.createPosition({
      credentialId,
      symbol: pos.symbol,
      side,
      entryPrice: entryPrice.toString(),
      currentPrice: pos.markPrice,
      currentSize: size.toString(),
      totalCostUsd: (size * entryPrice / leverage).toString(),
      leverage,
      marginType: 'isolated',
      takeProfitPrice: takeProfitPrice.toString(),
      stopLossPrice: stopLossPrice.toString(),
      source: 'IMPORTED',
      status: 'OPEN',
    });

    console.log(`  ✅ Imported ${pos.symbol} ${side}: ${size} @ ${entryPrice}`);
    console.log(`     TP: ${takeProfitPrice.toFixed(4)} (${tpPercent}%), SL: ${stopLossPrice.toFixed(4)} (${slPercent}%)`);
  }

  console.log('\n✅ Import complete!');
}

importMPI4Positions().catch(console.error);
