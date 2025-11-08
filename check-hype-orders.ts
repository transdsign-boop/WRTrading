import { storage } from "./server/storage";
import { AsterClient } from "./server/aster-client";

async function checkHypeOrders() {
  console.log("🔍 Checking HYPE position and orders on MPI3...\n");

  const mpi3Id = "407cb931-6376-477b-aa39-0a9f63aff0a6";

  // Get MPI3 credential
  const cred = await storage.getApiCredential(mpi3Id);
  if (!cred) {
    console.log("❌ MPI3 credential not found");
    return;
  }

  const client = new AsterClient({
    apiKey: cred.apiKey,
    apiSecret: cred.apiSecret,
  });

  // Get HYPE position from database
  const positions = await storage.getOpenPositions(mpi3Id);
  const hypePos = positions.find(p => p.symbol.includes("HYPE"));

  if (hypePos) {
    console.log("📊 Database Position:");
    console.log(`   Symbol: ${hypePos.symbol}`);
    console.log(`   Side: ${hypePos.side}`);
    console.log(`   Entry Price: ${hypePos.entryPrice}`);
    console.log(`   Current Price: ${hypePos.currentPrice}`);
    console.log(`   TP Price: ${hypePos.takeProfitPrice}`);
    console.log(`   SL Price: ${hypePos.stopLossPrice}`);
    console.log(`   TP Order ID: ${hypePos.takeProfitOrderId}`);
    console.log(`   SL Order ID: ${hypePos.stopLossOrderId}`);
  } else {
    console.log("❌ No HYPE position found in database for MPI3");
    return;
  }

  // Get HYPE position from exchange
  const exchangePositions = await client.getPositions();
  const hypeExchangePos = exchangePositions.find(p => p.symbol.includes("HYPE") && Math.abs(parseFloat(p.positionAmt)) > 0);

  if (hypeExchangePos) {
    console.log("\n📈 Exchange Position:");
    console.log(`   Symbol: ${hypeExchangePos.symbol}`);
    console.log(`   Position Amount: ${hypeExchangePos.positionAmt} (${parseFloat(hypeExchangePos.positionAmt) > 0 ? 'LONG' : 'SHORT'})`);
    console.log(`   Entry Price: ${hypeExchangePos.entryPrice}`);
    console.log(`   Mark Price: ${hypeExchangePos.markPrice}`);
    console.log(`   Position Side: ${hypeExchangePos.positionSide}`);
  }

  // Get open orders for HYPE
  const orders = await client.getOpenOrders(hypePos.symbol);
  const tpSlOrders = orders.filter(o =>
    o.type === "TAKE_PROFIT" ||
    o.type === "STOP_MARKET" ||
    o.type === "STOP" ||
    (o.type === "LIMIT" && (o as any).reduceOnly)
  );

  console.log(`\n📋 Open TP/SL Orders (${tpSlOrders.length}):`);
  for (const order of tpSlOrders) {
    console.log(`\n   Order ID: ${order.orderId}`);
    console.log(`   Type: ${order.type}`);
    console.log(`   Side: ${order.side}`);
    console.log(`   Quantity: ${order.origQty}`);
    if ((order as any).price) console.log(`   Price: ${(order as any).price}`);
    if ((order as any).stopPrice) console.log(`   Stop Price: ${(order as any).stopPrice}`);
    if (order.positionSide) console.log(`   Position Side: ${order.positionSide}`);
    if ((order as any).reduceOnly) console.log(`   Reduce Only: ${(order as any).reduceOnly}`);
    if ((order as any).workingType) console.log(`   Working Type: ${(order as any).workingType}`);
  }

  console.log("\n💡 Analysis:");
  if (hypePos && hypeExchangePos) {
    const entryPrice = parseFloat(hypeExchangePos.entryPrice);
    const markPrice = parseFloat(hypeExchangePos.markPrice);
    const slPrice = parseFloat(hypePos.stopLossPrice);
    const tpPrice = parseFloat(hypePos.takeProfitPrice);

    console.log(`   Entry: $${entryPrice.toFixed(4)}`);
    console.log(`   Mark:  $${markPrice.toFixed(4)}`);
    console.log(`   TP:    $${tpPrice.toFixed(4)} (${tpPrice > entryPrice ? 'ABOVE' : 'BELOW'} entry)`);
    console.log(`   SL:    $${slPrice.toFixed(4)} (${slPrice > entryPrice ? 'ABOVE' : 'BELOW'} entry)`);

    const isShort = parseFloat(hypeExchangePos.positionAmt) < 0;
    if (isShort) {
      console.log(`\n   This is a SHORT position.`);
      console.log(`   TP should be BELOW entry: ${tpPrice < entryPrice ? '✅ CORRECT' : '❌ WRONG'}`);
      console.log(`   SL should be ABOVE entry: ${slPrice > entryPrice ? '✅ CORRECT' : '❌ WRONG'}`);
    } else {
      console.log(`\n   This is a LONG position.`);
      console.log(`   TP should be ABOVE entry: ${tpPrice > entryPrice ? '✅ CORRECT' : '❌ WRONG'}`);
      console.log(`   SL should be BELOW entry: ${slPrice < entryPrice ? '✅ CORRECT' : '❌ WRONG'}`);
    }
  }
}

checkHypeOrders().catch(console.error);
