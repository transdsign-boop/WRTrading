// Replicate the exact signal generation logic to see what went wrong

const totalBalance = 8009.17; // Balance at trade time
const availableBalance = 121.13; // Available balance at trade time
const leverage = 3;
const basePercent = 5;
const maxPercent = 20;

// Liquidation info
const liquidationSize = 196.90; // USDT
const p50 = 261.32; // P50 for ASTER

// Calculate percentile
const percentileEstimate = (liquidationSize / p50) * 50;
const percentileMultiplier = Math.max(0.5, Math.min(2, percentileEstimate / 50));

console.log('📊 Signal Calculation Replication\n');
console.log('Input Values:');
console.log('  Total Balance:', totalBalance, 'USDT');
console.log('  Available Balance:', availableBalance, 'USDT');
console.log('  Leverage:', leverage + 'x');
console.log('  Base Position Size %:', basePercent + '%');
console.log('  Max Position Size %:', maxPercent + '%');
console.log('');

console.log('Liquidation Analysis:');
console.log('  Liquidation Size:', liquidationSize, 'USDT');
console.log('  P50:', p50, 'USDT');
console.log('  Estimated Percentile:', percentileEstimate.toFixed(1));
console.log('  Percentile Multiplier:', percentileMultiplier.toFixed(2) + 'x');
console.log('');

// Method 1: Using TOTAL BALANCE (as per code comments)
const baseSize1 = (totalBalance * leverage * basePercent) / 100;
const positionSize1 = baseSize1 * percentileMultiplier;
const maxSize1 = (totalBalance * leverage * maxPercent) / 100;
const finalSize1 = Math.min(positionSize1, maxSize1);

console.log('Method 1: Total Balance × Leverage × Base% × Percentile');
console.log('  Base Size (notional):', baseSize1.toFixed(2), 'USDT');
console.log('  × Percentile Multiplier:', percentileMultiplier.toFixed(2) + 'x');
console.log('  = Position Size:', positionSize1.toFixed(2), 'USDT');
console.log('  Max Size:', maxSize1.toFixed(2), 'USDT');
console.log('  Final Size (capped):', finalSize1.toFixed(2), 'USDT');
console.log('  Margin Required:', (finalSize1 / leverage).toFixed(2), 'USDT');
console.log('');

// Method 2: Using AVAILABLE BALANCE × Leverage
const baseSize2 = (availableBalance * leverage * basePercent) / 100;
const positionSize2 = baseSize2 * percentileMultiplier;
const maxSize2 = (availableBalance * leverage * maxPercent) / 100;
const finalSize2 = Math.min(positionSize2, maxSize2);

console.log('Method 2: Available Balance × Leverage × Base% × Percentile');
console.log('  Base Size (notional):', baseSize2.toFixed(2), 'USDT');
console.log('  × Percentile Multiplier:', percentileMultiplier.toFixed(2) + 'x');
console.log('  = Position Size:', positionSize2.toFixed(2), 'USDT');
console.log('  Max Size:', maxSize2.toFixed(2), 'USDT');
console.log('  Final Size (capped):', finalSize2.toFixed(2) + ' USDT **← This matches!**');
console.log('  Margin Required:', (finalSize2 / leverage).toFixed(2), 'USDT');
console.log('');

// Method 3: Base on total balance but don't multiply by leverage
const baseSize3 = (totalBalance * basePercent) / 100;
const positionSize3 = baseSize3 * percentileMultiplier * leverage;
const maxSize3 = (totalBalance * maxPercent) / 100 * leverage;
const finalSize3 = Math.min(positionSize3, maxSize3);

console.log('Method 3: (Total Balance × Base% × Percentile) × Leverage');
console.log('  Base Size (margin):', baseSize3.toFixed(2), 'USDT');
console.log('  × Percentile Multiplier:', percentileMultiplier.toFixed(2) + 'x');
console.log('  × Leverage:', leverage + 'x');
console.log('  = Position Size:', positionSize3.toFixed(2), 'USDT');
console.log('  Final Size (capped):', finalSize3.toFixed(2), 'USDT');
console.log('  Margin Required:', (finalSize3 / leverage).toFixed(2), 'USDT');
console.log('');

// What would give us 73.93 USDT?
const actualSize = 73.93;
console.log('🔍 Reverse Engineering (Actual: 73.93 USDT)');
console.log('');

// If it's based on total balance with leverage
const impliedPercent1 = (actualSize / (totalBalance * leverage * percentileMultiplier)) * 100;
console.log(`  If using total × leverage × percentile, base% would be: ${impliedPercent1.toFixed(2)}%`);

// If it's based on available balance
const impliedPercent2 = (actualSize / (totalBalance * percentileMultiplier)) * 100;
console.log(`  If using total × percentile (no leverage), base% would be: ${impliedPercent2.toFixed(2)}%`);

// If it's capped by available balance somehow
const availableMargin = availableBalance * 0.2; // If they're leaving 80% buffer
console.log(`  If capped at 20% of available balance: ${(availableMargin * leverage).toFixed(2)} USDT`);

const availableMargin2 = availableBalance * 0.5;
console.log(`  If capped at 50% of available balance: ${(availableMargin2 * leverage).toFixed(2)} USDT`);

const availableMargin3 = availableBalance * 0.6;
console.log(`  If capped at 60% of available balance: ${(availableMargin3 * leverage).toFixed(2)} USDT`);
