import { storage } from "./storage";

async function closeDuplicates() {
  const positions = await storage.getOpenPositions();
  
  // Find duplicates
  const seen = new Map();
  const duplicates = [];
  
  for (const pos of positions) {
    const key = `${pos.symbol}-${pos.side}`;
    if (seen.has(key)) {
      duplicates.push(pos);
      console.log('Duplicate found:', pos.symbol, pos.side, pos.id.substring(0, 8) + '...');
    } else {
      seen.set(key, pos);
    }
  }
  
  // Close duplicates
  for (const dup of duplicates) {
    console.log('Closing duplicate:', dup.id.substring(0, 8) + '...', dup.symbol, dup.side);
    await storage.closePosition(dup.id, 'MANUAL', '0');
  }
  
  console.log('\\nDone! Closed', duplicates.length, 'duplicates');
}

closeDuplicates();
