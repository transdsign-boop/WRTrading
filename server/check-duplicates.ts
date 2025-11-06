import { storage } from "./storage";

async function checkDuplicates() {
  const positions = await storage.getOpenPositions();
  const groups = new Map<string, any[]>();
  
  positions.forEach(p => {
    const key = `${p.symbol}-${p.side}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push({
      id: p.id.substring(0, 8) + '...',
      created: p.createdAt,
      status: p.status,
      entryPrice: p.entryPrice
    });
  });
  
  console.log('Checking for duplicates...\n');
  
  let found = false;
  groups.forEach((positions, key) => {
    if (positions.length > 1) {
      console.log(`${key}: ${positions.length} positions`);
      positions.forEach(p => {
        console.log(`  - ${p.id} created ${p.created} entry $${p.entryPrice}`);
      });
      console.log();
      found = true;
    }
  });
  
  if (!found) {
    console.log('✅ No duplicates found!');
  }
}

checkDuplicates();
