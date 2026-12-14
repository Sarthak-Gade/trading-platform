import YahooFinance from 'yahoo-finance2';
import { cached } from './cache';
import { HttpError } from './trading';
import prisma from './prisma';
import type { MarketQuote } from './quotes';

const yf = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

// ---------- Which indices have options ----------

export interface OptionIndexDef {
  key: string; // used in the URL and in option symbols
  name: string;
  yahoo: string; // Yahoo symbol of the index, gives the spot price
  nseSymbol: string | null; // NSE option-chain symbol, null when NSE has none (SENSEX is on BSE)
  lotSize: number; // contracts per lot. Check NSE/BSE circulars: exchanges revise these.
  strikeStep: number; // gap between two strikes
  expiry: 'weekly' | 'monthly';
  expiryWeekday: number; // 0 = Sunday ... 6 = Saturday
}

export const OPTION_INDEX_DEFS: OptionIndexDef[] = [
  { key: 'NIFTY', name: 'NIFTY 50', yahoo: '^NSEI', nseSymbol: 'NIFTY', lotSize: 65, strikeStep: 50, expiry: 'weekly', expiryWeekday: 2 },
  { key: 'BANKNIFTY', name: 'NIFTY BANK', yahoo: '^NSEBANK', nseSymbol: 'BANKNIFTY', lotSize: 30, strikeStep: 100, expiry: 'monthly', expiryWeekday: 2 },
  { key: 'SENSEX', name: 'SENSEX', yahoo: '^BSESN', nseSymbol: null, lotSize: 20, strikeStep: 100, expiry: 'weekly', expiryWeekday: 4 },
];

export function findOptionIndex(rawKey: string): OptionIndexDef | undefined {
  return OPTION_INDEX_DEFS.find((d) => d.key === rawKey.toUpperCase());
}

// ---------- Shapes sent to the client ----------

export interface OptionLeg {
  symbol: string; // e.g. NIFTY-09DEC26-26000-CE
  ltp: number;
  change: number;
  iv: number; // percent
  oi: number;
  volume: number;
  bid: number;
  ask: number;
}

export interface ChainRow {
  strike: number;
  ce: OptionLeg;
  pe: OptionLeg;
}

export interface OptionChain {
  key: string;
  name: string;
  lotSize: number;
  spot: number;
  atmStrike: number;
  expiry: string; // YYYY-MM-DD
  expiries: string[];
  source: 'nse' | 'simulated';
  rows: ChainRow[];
}

const STRIKES_EACH_SIDE = 15;
// How long one reply from NSE (or Yahoo) is shared between all users. Shorter means fresher prices
// but more requests to them. Do not go much below 2 seconds or NSE may start refusing us.
const LIVE_CACHE_MS = 3_000;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// NIFTY-09DEC26-26000-CE
export function optionSymbol(key: string, expiry: string, strike: number, side: 'CE' | 'PE'): string {
  const [y = '', m = '1', d = ''] = expiry.split('-');
  return `${key}-${d}${MONTHS[Number(m) - 1]}${y.slice(2)}-${strike}-${side}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ---------- Expiry dates ----------

// Expiry is at 3:30 pm IST, which is 10:00 UTC
export function expiryInstant(expiry: string): number {
  return Date.parse(`${expiry}T10:00:00Z`);
}

function toDateString(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// The next few expiry dates that have not passed yet
export function upcomingExpiries(def: OptionIndexDef, now = Date.now()): string[] {
  const out: string[] = [];
  const cursor = new Date(now);
  cursor.setUTCHours(0, 0, 0, 0);

  if (def.expiry === 'weekly') {
    for (let i = 0; i < 70 && out.length < 5; i++) {
      if (cursor.getUTCDay() === def.expiryWeekday && expiryInstant(toDateString(cursor)) > now) {
        out.push(toDateString(cursor));
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  } else {
    // Monthly: the last weekday of each month. Look at this month and the next few.
    for (let m = 0; out.length < 3 && m < 8; m++) {
      const last = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + m + 1, 0));
      while (last.getUTCDay() !== def.expiryWeekday) last.setUTCDate(last.getUTCDate() - 1);
      if (expiryInstant(toDateString(last)) > now) out.push(toDateString(last));
    }
  }
  return out;
}

// ---------- Simulated chain (Black-Scholes) ----------

const RISK_FREE = 0.065;
const BASE_IV = 0.14;

// Standard normal cumulative distribution (Abramowitz-Stegun approximation)
function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

// Black-Scholes price of a European option. T is in years.
export function blackScholes(spot: number, strike: number, T: number, sigma: number, isCall: boolean): number {
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(spot / strike) + (RISK_FREE + (sigma * sigma) / 2) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const disc = Math.exp(-RISK_FREE * T);
  return isCall
    ? spot * normCdf(d1) - strike * disc * normCdf(d2)
    : strike * disc * normCdf(-d2) - spot * normCdf(-d1);
}

// Volatility smile: options far from the spot get a higher IV
function simSigma(spot: number, strike: number): number {
  const m = Math.log(strike / spot);
  return BASE_IV + 1.5 * m * m;
}

// Years left until expiry, never below one hour so the formula cannot divide by zero
function yearsToExpiry(expiry: string): number {
  return Math.max((expiryInstant(expiry) - Date.now()) / (365 * 24 * 3600_000), 1 / 365 / 24);
}

// Simulated premium of one contract, on the 0.05 price tick
function simPremium(spot: number, strike: number, expiry: string, side: 'CE' | 'PE'): number {
  const price = Math.max(blackScholes(spot, strike, yearsToExpiry(expiry), simSigma(spot, strike), side === 'CE'), 0.05);
  return round2(Math.round(price / 0.05) * 0.05);
}

function simulateChain(def: OptionIndexDef, spot: number, expiry: string, expiries: string[]): OptionChain {
  const atm = Math.round(spot / def.strikeStep) * def.strikeStep;
  const rows: ChainRow[] = [];

  for (let i = -STRIKES_EACH_SIDE; i <= STRIKES_EACH_SIDE; i++) {
    const strike = atm + i * def.strikeStep;
    const sigma = simSigma(spot, strike);
    // Open interest and volume peak at the money and fade away from it (illustrative numbers)
    const fade = Math.exp(-Math.pow(i / 7, 2));

    const leg = (side: 'CE' | 'PE'): OptionLeg => {
      const ltp = simPremium(spot, strike, expiry, side);
      const spread = Math.max(0.05, round2(ltp * 0.004));
      const skew = side === 'CE' ? (i >= 0 ? 1.2 : 0.8) : i <= 0 ? 1.2 : 0.8; // more OI on the OTM side
      return {
        symbol: optionSymbol(def.key, expiry, strike, side),
        ltp,
        change: 0,
        iv: round2(sigma * 100),
        oi: Math.round((2_000_000 * fade * skew) / def.lotSize) * def.lotSize,
        volume: Math.round((800_000 * fade * skew) / def.lotSize) * def.lotSize,
        bid: round2(Math.max(ltp - spread, 0.05)),
        ask: round2(ltp + spread),
      };
    };
    rows.push({ strike, ce: leg('CE'), pe: leg('PE') });
  }

  return { key: def.key, name: def.name, lotSize: def.lotSize, spot, atmStrike: atm, expiry, expiries, source: 'simulated', rows };
}

// ---------- Real NSE chain (tried first) ----------

// NSE moved from nseindia.com to nseindia.in. Set NSE_BASE_URL in server/.env if it moves again.
const NSE_BASE = process.env.NSE_BASE_URL ?? 'https://www.nseindia.in';
const NSE_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  Referer: `${NSE_BASE}/option-chain`,
};

let nseCookie = '';
let nseCookieAt = 0;
// When NSE refuses us we stop asking for 5 minutes, so users are not kept waiting on a blocked service
let nseBlockedUntil = 0;

async function nseSessionCookie(): Promise<string> {
  if (nseCookie && Date.now() - nseCookieAt < 4 * 60_000) return nseCookie;
  const res = await fetch(`${NSE_BASE}/option-chain`, { headers: NSE_HEADERS, signal: AbortSignal.timeout(8000) });
  nseCookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  nseCookieAt = Date.now();
  return nseCookie;
}

interface NseLeg {
  lastPrice?: number;
  change?: number;
  impliedVolatility?: number;
  openInterest?: number;
  totalTradedVolume?: number;
  buyPrice1?: number;
  sellPrice1?: number;
  underlyingValue?: number;
}
interface NseRow {
  strikePrice: number;
  CE?: NseLeg;
  PE?: NseLeg;
}
interface NseChainRaw {
  spot: number;
  rows: NseRow[];
}

// "15-Dec-2026" -> "2026-12-15"
function nseDateToIso(s: string): string {
  const [d = '', mon = '', y = ''] = s.split('-');
  const m = MONTHS.indexOf(mon.toUpperCase()) + 1;
  return `${y}-${String(m).padStart(2, '0')}-${d.padStart(2, '0')}`;
}

// "2026-12-15" -> "15-Dec-2026"
function isoToNseDate(iso: string): string {
  const [y = '', m = '1', d = ''] = iso.split('-');
  const mon = MONTHS[Number(m) - 1] ?? '';
  return `${d}-${mon.charAt(0)}${mon.slice(1).toLowerCase()}-${y}`;
}

async function nseGet(path: string): Promise<unknown> {
  const cookie = await nseSessionCookie();
  const res = await fetch(`${NSE_BASE}${path}`, {
    headers: { ...NSE_HEADERS, Cookie: cookie },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`NSE returned HTTP ${res.status}`);
  return res.json();
}

// The expiry dates NSE lists for an index (YYYY-MM-DD, nearest first)
async function fetchNseExpiries(nseSymbol: string): Promise<string[]> {
  const json = (await nseGet(`/api/option-chain-contract-info?symbol=${nseSymbol}`)) as { expiryDates?: string[] };
  if (!Array.isArray(json.expiryDates) || json.expiryDates.length === 0) throw new Error('NSE returned no expiry dates');
  return json.expiryDates.map(nseDateToIso);
}

// The whole chain for one expiry
async function fetchNseChain(nseSymbol: string, expiry: string): Promise<NseChainRaw> {
  const json = (await nseGet(
    `/api/option-chain-v3?type=Indices&symbol=${nseSymbol}&expiry=${isoToNseDate(expiry)}`
  )) as { records?: { underlyingValue?: number; data?: NseRow[] } };
  const rec = json.records;
  if (!rec || !Array.isArray(rec.data) || rec.data.length === 0) throw new Error('NSE option chain had an unexpected format');
  const spot = rec.underlyingValue ?? rec.data.find((r) => r.CE)?.CE?.underlyingValue;
  if (typeof spot !== 'number' || !(spot > 0)) throw new Error('NSE option chain had no index level');
  return { spot, rows: rec.data };
}

// Expiry dates from NSE, or null when NSE cannot be reached right now
async function nseExpiryList(def: OptionIndexDef): Promise<string[] | null> {
  if (!def.nseSymbol || Date.now() < nseBlockedUntil) return null;
  try {
    const { value } = await cached('nseOptionExpiries', def.key, 5 * 60_000, () => fetchNseExpiries(def.nseSymbol as string));
    return value;
  } catch (error) {
    nseBlockedUntil = Date.now() + 5 * 60_000;
    console.warn(`[options] NSE expiry list unavailable for ${def.key}, using the simulated chain:`, error instanceof Error ? error.message : error);
    return null;
  }
}

function legFromNse(key: string, expiry: string, strike: number, side: 'CE' | 'PE', l: NseLeg | undefined): OptionLeg {
  const bid = l?.buyPrice1 ?? 0;
  const ask = l?.sellPrice1 ?? 0;
  // A contract that has not traded today has a last price of 0: show the middle of the bid and ask instead
  const ltp = l?.lastPrice && l.lastPrice > 0 ? l.lastPrice : bid > 0 && ask > 0 ? round2((bid + ask) / 2) : 0;
  return {
    symbol: optionSymbol(key, expiry, strike, side),
    ltp,
    change: round2(l?.change ?? 0),
    iv: round2(l?.impliedVolatility ?? 0),
    oi: l?.openInterest ?? 0,
    volume: l?.totalTradedVolume ?? 0,
    bid,
    ask,
  };
}

async function tryNseChain(def: OptionIndexDef, wantedExpiry: string | null): Promise<OptionChain | null> {
  const expiries = await nseExpiryList(def);
  if (!expiries || expiries.length === 0 || !def.nseSymbol) return null;
  const nseSymbol = def.nseSymbol;

  try {
    const expiry = wantedExpiry && expiries.includes(wantedExpiry) ? wantedExpiry : (expiries[0] as string);
    const { value: raw } = await cached('nseOptionRaw', `${def.key}|${expiry}`, LIVE_CACHE_MS, () => fetchNseChain(nseSymbol, expiry));
    const wanted = raw.rows.filter((r) => r.CE && r.PE).sort((a, b) => a.strikePrice - b.strikePrice);
    if (wanted.length === 0) throw new Error('NSE chain had no rows for this expiry');

    // Keep only the strikes around the spot
    let atmIndex = 0;
    let bestGap = Infinity;
    wanted.forEach((r, i) => {
      const gap = Math.abs(r.strikePrice - raw.spot);
      if (gap < bestGap) {
        bestGap = gap;
        atmIndex = i;
      }
    });
    const slice = wanted.slice(Math.max(0, atmIndex - STRIKES_EACH_SIDE), atmIndex + STRIKES_EACH_SIDE + 1);

    return {
      key: def.key,
      name: def.name,
      lotSize: def.lotSize,
      spot: raw.spot,
      atmStrike: wanted[atmIndex]?.strikePrice ?? raw.spot,
      expiry,
      expiries: expiries.slice(0, 5),
      source: 'nse',
      rows: slice.map((r) => ({
        strike: r.strikePrice,
        ce: legFromNse(def.key, expiry, r.strikePrice, 'CE', r.CE),
        pe: legFromNse(def.key, expiry, r.strikePrice, 'PE', r.PE),
      })),
    };
  } catch (error) {
    nseBlockedUntil = Date.now() + 5 * 60_000;
    console.warn(`[options] NSE option chain unavailable for ${def.key}, using the simulated chain:`, error instanceof Error ? error.message : error);
    return null;
  }
}

// ---------- Public entry point ----------

interface IndexSpot {
  price: number;
  marketState: string | null;
}

async function getIndexSpot(def: OptionIndexDef): Promise<IndexSpot> {
  const { value } = await cached('optionSpot', 'all', LIVE_CACHE_MS, async () => {
    const raw = await yf.quote(OPTION_INDEX_DEFS.map((d) => d.yahoo));
    const list = Array.isArray(raw) ? raw : [raw];
    const map: Record<string, IndexSpot> = {};
    for (const q of list) {
      if (typeof q.regularMarketPrice === 'number') {
        map[q.symbol] = { price: q.regularMarketPrice, marketState: q.marketState ?? null };
      }
    }
    return map;
  });
  const spot = value[def.yahoo];
  if (!spot || !(spot.price > 0)) throw new HttpError(503, 'Index price is not available right now');
  return spot;
}

async function getSpot(def: OptionIndexDef): Promise<number> {
  return (await getIndexSpot(def)).price;
}

export async function getOptionChain(rawKey: string, wantedExpiry: string | null): Promise<OptionChain> {
  const def = findOptionIndex(rawKey);
  if (!def) throw new HttpError(404, 'Options are not available for this index');

  const real = await tryNseChain(def, wantedExpiry);
  if (real) return real;

  const expiries = upcomingExpiries(def);
  const expiry = wantedExpiry && expiries.includes(wantedExpiry) ? wantedExpiry : expiries[0];
  if (!expiry) throw new HttpError(503, 'No upcoming expiry found for this index');
  const spot = await getSpot(def);
  return simulateChain(def, spot, expiry, expiries);
}

// ---------- One contract: its symbol, its price, its instrument row ----------

export interface ParsedOption {
  def: OptionIndexDef;
  expiry: string; // YYYY-MM-DD
  strike: number;
  side: 'CE' | 'PE';
}

// NIFTY-09DEC26-26000-CE -> its parts, or null when the text is not an option symbol of ours
export function parseOptionSymbol(symbol: string): ParsedOption | null {
  const match = /^([A-Z]+)-(\d{2})([A-Z]{3})(\d{2})-(\d+)-(CE|PE)$/.exec(symbol);
  if (!match) return null;
  const [, key = '', day = '', mon = '', yy = '', strikeText = '', side = ''] = match;
  const def = findOptionIndex(key);
  const monthIndex = MONTHS.indexOf(mon);
  if (!def || monthIndex < 0) return null;
  const expiry = `20${yy}-${String(monthIndex + 1).padStart(2, '0')}-${day}`;
  return { def, expiry, strike: Number(strikeText), side: side as 'CE' | 'PE' };
}

// The live NSE premium of one contract, or null when NSE has no usable price for it
async function nseContractPrice(p: ParsedOption): Promise<number | null> {
  const nseSymbol = p.def.nseSymbol;
  if (!nseSymbol) return null;
  const expiries = await nseExpiryList(p.def);
  if (!expiries || !expiries.includes(p.expiry)) return null;
  try {
    const { value: raw } = await cached('nseOptionRaw', `${p.def.key}|${p.expiry}`, LIVE_CACHE_MS, () => fetchNseChain(nseSymbol, p.expiry));
    const row = raw.rows.find((r) => r.strikePrice === p.strike);
    const price = (p.side === 'CE' ? row?.CE : row?.PE)?.lastPrice;
    return typeof price === 'number' && price > 0 ? price : null;
  } catch {
    nseBlockedUntil = Date.now() + 5 * 60_000;
    return null;
  }
}

// Plugs into getQuote() so orders, the price watcher and the quote endpoint all work for options
export async function getOptionQuote(symbol: string): Promise<MarketQuote> {
  const p = parseOptionSymbol(symbol);
  if (!p) throw new HttpError(404, 'Unknown option contract');
  if (expiryInstant(p.expiry) <= Date.now()) throw new HttpError(400, 'This option contract has expired');

  const index = await getIndexSpot(p.def);
  const price = (await nseContractPrice(p)) ?? simPremium(index.price, p.strike, p.expiry, p.side);

  return {
    symbol,
    price,
    previousClose: null,
    change: null,
    changePercent: null,
    dayHigh: null,
    dayLow: null,
    marketState: index.marketState,
    fetchedAt: Date.now(),
  };
}

// Finds the tradable instrument for a contract, creating it the first time anyone trades it
export async function getOrCreateOptionInstrument(rawKey: string, expiry: string, strike: number, side: 'CE' | 'PE') {
  const def = findOptionIndex(rawKey);
  if (!def) throw new HttpError(404, 'Options are not available for this index');
  const available = ((await nseExpiryList(def)) ?? upcomingExpiries(def)).slice(0, 5);
  if (!available.includes(expiry)) throw new HttpError(400, 'That expiry date is not available');
  if (!Number.isInteger(strike) || strike <= 0 || strike % def.strikeStep !== 0) {
    throw new HttpError(400, `Strike must be a multiple of ${def.strikeStep}`);
  }
  const spot = await getSpot(def);
  if (Math.abs(strike - spot) > spot * 0.25) throw new HttpError(400, 'That strike is too far from the current index price');

  const symbol = optionSymbol(def.key, expiry, strike, side);
  const [y = '', m = '1', d = ''] = expiry.split('-');
  return prisma.instrument.upsert({
    where: { symbol },
    update: {},
    create: {
      symbol,
      name: `${def.name} ${d} ${MONTHS[Number(m) - 1]} ${y} ${strike} ${side}`,
      type: 'OPTION',
      exchange: def.nseSymbol ? 'NFO' : 'BFO',
      lotSize: def.lotSize,
    },
  });
}


// The official settlement level of an index on an expiry date: its closing value that day.
// Returns null when Yahoo has no daily candle for that date yet (the caller tries again later).
export async function getIndexCloseOn(def: OptionIndexDef, expiry: string): Promise<number | null> {
  const day = Date.parse(`${expiry}T00:00:00Z`);
  const result = await yf.chart(def.yahoo, {
    period1: new Date(day - 24 * 3600_000),
    period2: new Date(day + 2 * 24 * 3600_000),
    interval: '1d',
  });
  const IST_MS = 5.5 * 3600_000;
  for (const q of result.quotes) {
    if (typeof q.close !== 'number' || !Number.isFinite(q.close)) continue;
    // The candle's date, as an Indian calendar date
    const candleDay = new Date(new Date(q.date).getTime() + IST_MS).toISOString().slice(0, 10);
    if (candleDay === expiry) return q.close;
  }
  return null;
}