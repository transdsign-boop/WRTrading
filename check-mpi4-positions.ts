import { storage } from './server/storage';
import { AsterClient } from './server/aster-client';

async function checkMPI4Positions() {
  const credentialId = 'e8572b14-356e-4fb5-9ee6-6f4a7c460b73'; // MPI4

  console.log('🔍 Checking MPI4 positions...\n');

  // Get credential
  const credential = await storage.getApiCredential(credentialId);
  if (!credential) {
    console.log('❌ Credential not found');
    return;
  }

  // Check database positions
  const dbPositions = await storage.getOpenPositions(credentialId);
  console.log('📊 Database Positions:', dbPositions.length);
  for (const pos of dbPositions) {
    console.log(`  - ${pos.symbol} ${pos.side}: ${pos.currentSize} @ ${pos.entryPrice}`);
    console.log(`    Status: ${pos.status}, Source: ${pos.source}`);
  }
  console.log('');

  // Check exchange positions
  const asterClient = new AsterClient({
    apiKey: credential.apiKey,
    apiSecret: credential.apiSecret,
  });

  const exchangePositions = await asterClient.getPositions(false);
  const openExchangePositions = exchangePositions.filter(p => parseFloat(p.positionAmt) !== 0);

  console.log('📈 Exchange Positions:', openExchangePositions.length);
  for (const pos of openExchangePositions) {
    console.log(`  - ${pos.symbol} ${pos.positionSide}: ${pos.positionAmt} @ ${pos.entryPrice}`);
    console.log(`    Mark Price: ${pos.markPrice}, PnL: ${pos.unRealizedProfit}`);
  }
  console.log('');

  // Check for mismatches
  const dbSymbols = new Set(dbPositions.map(p => `${p.symbol}-${p.side}`));
  const exchangeSymbols = new Set(openExchangePositions.map(p => `${p.symbol}-${p.positionSide}`));

  const inExchangeNotDB = openExchangePositions.filter(p =>
    !dbSymbols.has(`${p.symbol}-${p.positionSide}`)
  );

  const inDBNotExchange = dbPositions.filter(p =>
    !exchangeSymbols.has(`${p.symbol}-${p.side}`)
  );

  if (inExchangeNotDB.length > 0) {
    console.log('⚠️  Positions on exchange but NOT in database:');
    for (const pos of inExchangeNotDB) {
      console.log(`  - ${pos.symbol} ${pos.positionSide}: ${pos.positionAmt}`);
    }
    console.log('');
  }

  if (inDBNotExchange.length > 0) {
    console.log('⚠️  Positions in database but NOT on exchange:');
    for (const pos of inDBNotExchange) {
      console.log(`  - ${pos.symbol} ${pos.side}: ${pos.currentSize}`);
    }
    console.log('');
  }

  if (inExchangeNotDB.length === 0 && inDBNotExchange.length === 0) {
    console.log('✅ Database and exchange are in sync!');
  }
}

checkMPI4Positions().catch(console.error);
