import { storage } from './server/storage';

async function checkAsterPosition() {
  const credentialId = '407cb931-6376-477b-aa39-0a9f63aff0a6'; // MPI3
  const symbol = 'ASTERUSDT';

  const positions = await storage.getOpenPositions(credentialId);
  const asterPos = positions.find(p => p.symbol === symbol);

  if (asterPos) {
    console.log('ASTERUSDT Position:');
    console.log('  Entry Price:', asterPos.entryPrice);
    console.log('  TP Price:', asterPos.takeProfitPrice);
    console.log('  SL Price:', asterPos.stopLossPrice);
    console.log('  Side:', asterPos.side);

    // Calculate actual TP%
    const entry = parseFloat(asterPos.entryPrice);
    const tp = parseFloat(asterPos.takeProfitPrice);

    let tpPercent;
    if (asterPos.side === 'LONG') {
      tpPercent = ((tp - entry) / entry) * 100;
    } else {
      tpPercent = ((entry - tp) / entry) * 100;
    }

    console.log('  Calculated TP %:', tpPercent.toFixed(2) + '%');
  } else {
    console.log('No open ASTERUSDT position found for MPI3');
  }
}

checkAsterPosition().catch(console.error);
