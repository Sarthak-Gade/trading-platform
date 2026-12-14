import { Prisma } from '@prisma/client';
import prisma from './prisma';
import { recordTransaction } from './ledger';
import { roundMoney } from './trading';
import { closeOrder } from './orderEngine';
import { expiryInstant, getIndexCloseOn, parseOptionSymbol } from './optionChain';

const CHECK_EVERY_MS = 60_000;
// Wait a little after 3:30 pm so the day's closing value is available
const SETTLE_DELAY_MS = 15 * 60_000;

// What one option is worth at expiry: how far it is in the money, never below zero
export function intrinsicValue(side: 'CE' | 'PE', strike: number, settlementPrice: number): number {
  const v = side === 'CE' ? settlementPrice - strike : strike - settlementPrice;
  return roundMoney(Math.max(v, 0));
}

export interface SettleOptions {
  // Settlement levels typed in by an admin, by index key, e.g. { NIFTY: 25900 }
  prices?: Record<string, number>;
  // Settle even if the contract has not expired yet (testing only, needs `prices`)
  force?: boolean;
}

export interface SettleResult {
  settled: number;
  cancelledOrders: number;
  skipped: string[];
}

const closeCache = new Map<string, number>(); // a closing value never changes, so keep it
let running = false;

// One pass: cancel pending orders on expired contracts, then settle every open option position that has expired
export async function settleExpiredOptions(opts: SettleOptions = {}): Promise<SettleResult> {
  const result: SettleResult = { settled: 0, cancelledOrders: 0, skipped: [] };
  const now = Date.now();
  const isDue = (expiry: string) => opts.force === true || expiryInstant(expiry) + SETTLE_DELAY_MS <= now;

  // 1. Pending orders on expired contracts can never fill. Cancel them (a buy gets its blocked money back).
  const pending = await prisma.order.findMany({
    where: { status: 'pending', instrument: { type: 'OPTION' } },
    include: { instrument: true },
  });
  for (const order of pending) {
    const p = parseOptionSymbol(order.instrument.symbol);
    if (!p || expiryInstant(p.expiry) > now) continue; // not expired (force does not cancel orders)
    await closeOrder(order.id, 'Contract expired');
    result.cancelledOrders++;
  }

  // 2. Open positions on due contracts
  const positions = await prisma.position.findMany({
    where: { instrument: { type: 'OPTION' }, netQty: { not: 0 } },
    include: { instrument: true },
  });

  const levels = new Map<string, number | null>(); // settlement level per index and expiry
  for (const position of positions) {
    const symbol = position.instrument.symbol;
    const p = parseOptionSymbol(symbol);
    if (!p || !isDue(p.expiry)) continue;

    const levelKey = `${p.def.key}|${p.expiry}`;
    if (!levels.has(levelKey)) {
      let level: number | null = null;
      const manual = opts.prices?.[p.def.key];
      if (typeof manual === 'number' && Number.isFinite(manual) && manual > 0) {
        level = manual;
      } else if (closeCache.has(levelKey)) {
        level = closeCache.get(levelKey) ?? null;
      } else {
        try {
          level = await getIndexCloseOn(p.def, p.expiry);
          if (level !== null) closeCache.set(levelKey, level);
        } catch (error) {
          console.error(`[expiry] could not fetch the ${p.def.key} close for ${p.expiry}:`, error);
        }
      }
      levels.set(levelKey, level);
    }
    const level = levels.get(levelKey) ?? null;
    if (level === null) {
      result.skipped.push(`${symbol} (no ${p.def.key} closing value for ${p.expiry} yet)`);
      continue;
    }

    const intrinsic = intrinsicValue(p.side, p.strike, level);
    try {
      const done = await prisma.$transaction(
        async (tx) => {
          // Claim the position: only one run can delete it, so a settlement can never be paid twice
          const fresh = await tx.position.findUnique({ where: { id: position.id } });
          if (!fresh || fresh.netQty === 0) return false;
          const claimed = await tx.position.deleteMany({ where: { id: position.id, netQty: fresh.netQty } });
          if (claimed.count === 0) return false;

          const qty = Math.abs(fresh.netQty);
          const isLong = fresh.netQty > 0;
          const total = roundMoney(qty * intrinsic);

          const order = await tx.order.create({
            data: {
              userId: position.userId,
              instrumentId: position.instrumentId,
              type: isLong ? 'sell' : 'buy',
              orderType: 'market',
              productType: position.productType,
              qty,
              orderPrice: intrinsic,
              status: 'executed',
              validity: 'DAY',
              note: `Expiry settlement at index level ${level}`,
            },
          });
          // A settlement trade, so it shows in the trade history. Charges are not modelled for settlement.
          await tx.trade.create({
            data: {
              userId: position.userId,
              instrumentId: position.instrumentId,
              orderId: order.id,
              pricePerShare: intrinsic,
              sharesQty: qty,
              totalPrice: total,
            },
          });

          // A long position receives its intrinsic value, a short one pays it
          const delta = isLong ? total : -total;
          const balance = await tx.balance.update({
            where: { userId: position.userId },
            data: { availableBalance: { increment: delta } },
          });
          const pnl = roundMoney((intrinsic - Number(fresh.avgPrice)) * fresh.netQty);
          await recordTransaction(
            tx,
            position.userId,
            delta >= 0 ? 'trade_credit' : 'trade_debit',
            intrinsic > 0
              ? `Expiry settlement of ${symbol} (Qty: ${qty}) at ${intrinsic.toFixed(2)} per unit, index closed at ${level}. P&L ${pnl.toFixed(2)}`
              : `${symbol} (Qty: ${qty}) expired worthless, index closed at ${level}. P&L ${pnl.toFixed(2)}`,
            delta,
            Number(balance.availableBalance)
          );
          return true;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
      );
      if (done) {
        result.settled++;
        console.log(`[expiry] settled ${symbol} qty ${position.netQty} at ${intrinsic} (index ${level})`);
      }
    } catch (error) {
      console.error(`[expiry] could not settle ${symbol}, will retry:`, error);
      result.skipped.push(`${symbol} (error, will retry)`);
    }
  }
  return result;
}

export function startExpirySettlement() {
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const r = await settleExpiredOptions();
      if (r.settled || r.cancelledOrders) {
        console.log(`[expiry] settled ${r.settled} positions, cancelled ${r.cancelledOrders} orders`);
      }
    } catch (error) {
      console.error('[expiry] settlement pass failed:', error);
    } finally {
      running = false;
    }
  };
  setTimeout(() => void run(), 15_000); // catches anything that expired while the server was off
  setInterval(() => void run(), CHECK_EVERY_MS);
  console.log(`[expiry] checking for expired option positions every ${CHECK_EVERY_MS / 1000}s`);
}