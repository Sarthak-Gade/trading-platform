/**
 * Indian equity trading charges (brokerage, STT, exchange fee, SEBI fee, GST, stamp duty).
 *
 * Rates follow the TradeArena project. They are a simulation of typical NSE equity charges,
 * not a statement of what any real broker charges today.
 *
 * Every amount is rounded to 2 decimals (paise), and totalCharges is the sum of the rounded parts,
 * so the numbers shown to the user always add up exactly.
 */

export interface ChargesInput {
  direction: 'buy' | 'sell';
  quantity: number;
  price: number;
  // MIS is intraday. Everything else (CNC, NRML) is charged at delivery rates.
    productType: string;   //code
  // Index option contracts have their own charge rates and ignore the equity ones
  isOption?: boolean;
}
export interface Charges {
  tradeValue: number;
  brokerage: number;
  stt: number;
  exchangeCharges: number;
  sebiCharges: number;
  gst: number;
  stampDuty: number;
  totalCharges: number;
}

// Brokerage: a percentage of trade value, capped at a flat maximum per order
const BROKERAGE_RATE_DELIVERY = 0.0005; // 0.05%
const BROKERAGE_RATE_INTRADAY = 0.0003; // 0.03%
const BROKERAGE_MAX = 20;

// Securities Transaction Tax
const STT_RATE_DELIVERY = 0.001; // 0.1% on both buy and sell
const STT_RATE_INTRADAY_SELL = 0.00025; // 0.025% on sell only

const EXCHANGE_RATE = 0.0000345; // 0.00345% of trade value (NSE equity)
const SEBI_RATE = 0.000001; // 0.0001% of trade value (Rs 10 per crore)
const GST_RATE = 0.18; // on brokerage + exchange charges + SEBI fee

// Stamp duty: buy side only
const STAMP_RATE_DELIVERY = 0.00015; // 0.015%
const STAMP_RATE_INTRADAY = 0.00003; // 0.003%

// Index options. Rates are those NSE and the Finance Act 2026 list for options premium.
// Brokerage is a flat fee per order, the way discount brokers charge it. Like the equity rates,
// they simulate typical charges and are not any broker's real price list.
const OPTION_BROKERAGE_FLAT = 20;
const OPTION_STT_RATE_SELL = 0.0015; // 0.15% of premium, sell side only (from 1 April 2026)
const OPTION_EXCHANGE_RATE = 0.00003553; // Rs 3,553 per crore of premium (from 1 March 2026)
const OPTION_STAMP_RATE_BUY = 0.00003; // 0.003%, buy side only

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function calculateCharges({ direction, quantity, price, productType, isOption = false }: ChargesInput): Charges {
  const isIntraday = productType === 'MIS';
  const tradeValue = round2(quantity * price);

    const brokerage = isOption
    ? round2(Math.min(OPTION_BROKERAGE_FLAT, tradeValue))
    : round2(Math.min(tradeValue * (isIntraday ? BROKERAGE_RATE_INTRADAY : BROKERAGE_RATE_DELIVERY), BROKERAGE_MAX));

  let sttRate = STT_RATE_DELIVERY;
  if (isIntraday) {
    sttRate = direction === 'sell' ? STT_RATE_INTRADAY_SELL : 0;
  }
    if (isOption) sttRate = direction === 'sell' ? OPTION_STT_RATE_SELL : 0;
  const stt = round2(tradeValue * sttRate);

  const exchangeCharges = round2(tradeValue * (isOption ? OPTION_EXCHANGE_RATE : EXCHANGE_RATE));
  const sebiCharges = round2(tradeValue * SEBI_RATE);
  const gst = round2((brokerage + exchangeCharges + sebiCharges) * GST_RATE);

  let stampRate = 0;
  if (direction === 'buy') {
    stampRate = isOption ? OPTION_STAMP_RATE_BUY : isIntraday ? STAMP_RATE_INTRADAY : STAMP_RATE_DELIVERY;
  }
  const stampDuty = round2(tradeValue * stampRate);

  const totalCharges = round2(brokerage + stt + exchangeCharges + sebiCharges + gst + stampDuty);

  return { tradeValue, brokerage, stt, exchangeCharges, sebiCharges, gst, stampDuty, totalCharges };
}