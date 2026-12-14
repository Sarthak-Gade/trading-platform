import { useEffect, useRef, useState } from 'react';
import { useAuth } from './context/AuthContext';
import { useBalance } from './context/BalanceContext';
import { apiFetch } from './api';
import { inr, tone } from './format';
import Icon from './Icon';
import OptionTicket, { type OptionContract } from './OptionTicket';

interface OptionIndex {
  key: string;
  name: string;
  lotSize: number;
}

interface OptionLeg {
  symbol: string;
  ltp: number;
  change: number;
  iv: number;
  oi: number;
  volume: number;
  bid: number;
  ask: number;
}

interface ChainRow {
  strike: number;
  ce: OptionLeg;
  pe: OptionLeg;
}

interface OptionChainData {
  key: string;
  name: string;
  lotSize: number;
  spot: number;
  atmStrike: number;
  expiry: string;
  expiries: string[];
  source: 'nse' | 'simulated';
  rows: ChainRow[];
}

// How often the page asks the server for new prices. The server shares one NSE reply for 3 seconds,
// so going lower than this would only repeat the same numbers.
const REFRESH_MS = 3_000;

type Direction = 'up' | 'down';
// The latest move of one price. n counts the moves, so every move replays the flash.
interface Move {
  dir: Direction;
  n: number;
}

// Which prices went up or down between two replies of the same chain.
// Contracts are keyed by symbol; the index level by 'spot'.
function findMoves(prev: OptionChainData, next: OptionChainData): Record<string, Direction> {
  const moves: Record<string, Direction> = {};
  if (next.spot !== prev.spot) moves.spot = next.spot > prev.spot ? 'up' : 'down';
  const before = new Map<string, number>();
  for (const r of prev.rows) {
    before.set(r.ce.symbol, r.ce.ltp);
    before.set(r.pe.symbol, r.pe.ltp);
  }
  for (const r of next.rows) {
    for (const leg of [r.ce, r.pe]) {
      const old = before.get(leg.symbol);
      if (old !== undefined && old !== leg.ltp) moves[leg.symbol] = leg.ltp > old ? 'up' : 'down';
    }
  }
  return moves;
}

// One price. The text takes the colour of the day's change, and flashes green or red when it just moved.
function Price({ text, tint, move }: { text: string; tint: Direction | ''; move?: Move }) {
  return (
    <span key={move?.n ?? 0} className={`opt-price${tint ? ` ${tint}` : ''}${move ? ` flash-${move.dir}` : ''}`}>
      {text}
    </span>
  );
}

// 1,23,456 -> 1.23 L, 1,23,45,678 -> 1.23 Cr
function compact(n: number): string {
  if (n >= 1e7) return `${(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `${(n / 1e5).toFixed(2)} L`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)} K`;
  return String(n);
}

function expiryLabel(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' });
}

// Green when the contract is up on the day, red when down (NSE sends the change since yesterday's close)
function dayTint(change: number): Direction | '' {
  const t = tone(change);
  return t === 'up' ? 'up' : t === 'down' ? 'down' : '';
}

function OptionChain() {
  const { token } = useAuth();
  const { refresh: refreshBalance } = useBalance();

  const [indices, setIndices] = useState<OptionIndex[]>([]);
  const [selectedKey, setSelectedKey] = useState('NIFTY');
  const [expiry, setExpiry] = useState<string | null>(null);
  const [chain, setChain] = useState<OptionChainData | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [moves, setMoves] = useState<Record<string, Move>>({});
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [contract, setContract] = useState<OptionContract | null>(null);

  const chainRef = useRef<OptionChainData | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const atmRef = useRef<HTMLTableRowElement | null>(null);

  // Which indices have options
  useEffect(() => {
    if (!token) return;
    apiFetch('/api/options/indices', token)
      .then((res: { indices: OptionIndex[] }) => setIndices(res.indices))
      .catch(() => undefined);
  }, [token]);

  // The chain for the chosen index and expiry, refreshed every few seconds
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const load = () => {
      if (document.hidden) return; // nobody is looking, so do not ask the server
      const query = expiry ? `?expiry=${encodeURIComponent(expiry)}` : '';
      apiFetch(`/api/options/${encodeURIComponent(selectedKey)}/chain${query}`, token)
        .then((res: OptionChainData) => {
          if (cancelled) return;
          // Compare with the previous reply of the same chain to find the prices that moved
          const prev = chainRef.current;
          chainRef.current = res;
          if (prev && prev.key === res.key && prev.expiry === res.expiry) {
            const found = findMoves(prev, res);
            const keys = Object.keys(found);
            if (keys.length > 0) {
              setMoves((old) => {
                const next = { ...old };
                for (const k of keys) next[k] = { dir: found[k] as Direction, n: (old[k]?.n ?? 0) + 1 };
                return next;
              });
            }
          }
          setChain(res);
          setUpdatedAt(Date.now());
          setFailure(null);
        })
        .catch((err) => {
          if (!cancelled) {
            setFailure({ key: selectedKey, message: err instanceof Error ? err.message : 'Could not load the option chain' });
          }
        });
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    // Catch up straight away when the user comes back to this tab
    const onVisible = () => {
      if (!document.hidden) load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [token, selectedKey, expiry]);

  const data = chain && chain.key === selectedKey ? chain : null;
  const message = failure && failure.key === selectedKey ? failure.message : '';

  // Bring the at-the-money strike into view when an index or expiry is first shown (not on every refresh)
  const scrollKey = data ? `${data.key}|${data.expiry}` : '';
  useEffect(() => {
    const box = scrollRef.current;
    const row = atmRef.current;
    if (!scrollKey || !box || !row) return;
    box.scrollTop += row.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 2 + row.clientHeight / 2;
  }, [scrollKey]);

  const chooseIndex = (key: string) => {
    setSelectedKey(key);
    setExpiry(null);
    setContract(null);
  };

  // Clicking a price opens the order ticket for that contract
  const pick = (leg: OptionLeg, strike: number, side: 'CE' | 'PE') => {
    if (!data) return;
    setContract({
      indexKey: data.key,
      expiry: data.expiry,
      strike,
      side,
      symbol: leg.symbol,
      lotSize: data.lotSize,
      ltp: leg.ltp,
    });
  };

  const priceButton = (leg: OptionLeg, strike: number, side: 'CE' | 'PE') => (
    <button
      type="button"
      className={`opt-ltp${contract?.symbol === leg.symbol ? ' selected' : ''}`}
      onClick={() => pick(leg, strike, side)}
      title={`Trade ${strike} ${side}`}
    >
      <Price text={inr(leg.ltp)} tint={dayTint(leg.change)} move={moves[leg.symbol]} />
    </button>
  );

  return (
    <div className="page page-wide">
      <div className="page-head">
        <div>
          <h1>Option chain</h1>
          <p>Pick an index and expiry, then click a price to buy or sell that contract.</p>
        </div>
      </div>

      <div className="opt-grid">
        <section className="opt-main">
          <div className="card">
            <div className="card-head">
              <div className="pill-tabs">
                {indices.map((ix) => (
                  <button
                    key={ix.key}
                    type="button"
                    className={`pill-tab${ix.key === selectedKey ? ' active' : ''}`}
                    onClick={() => chooseIndex(ix.key)}
                  >
                    {ix.name}
                  </button>
                ))}
              </div>
              {data && (
                <span className="opt-status">
                  {updatedAt !== null && (
                    <small className="muted">Updated {new Date(updatedAt).toLocaleTimeString('en-IN')}</small>
                  )}
                  <span className={`badge ${data.source === 'nse' ? 'badge-green' : 'badge-amber'}`}>
                    {data.source === 'nse' ? 'Live NSE data' : 'Simulated prices'}
                  </span>
                </span>
              )}
            </div>

            {data && (
              <div className="opt-summary">
                <div>
                  <span className="muted">Spot</span>
                  <b><Price text={inr(data.spot)} tint={moves.spot?.dir ?? ''} move={moves.spot} /></b>
                </div>
                <div>
                  <span className="muted">ATM strike</span>
                  <b>{data.atmStrike}</b>
                </div>
                <div>
                  <span className="muted">Lot size</span>
                  <b>{data.lotSize}</b>
                </div>
                <div className="pill-tabs">
                  {data.expiries.map((ex) => (
                    <button
                      key={ex}
                      type="button"
                      className={`pill-tab${ex === data.expiry ? ' active' : ''}`}
                      onClick={() => {
                        setExpiry(ex);
                        setContract(null);
                      }}
                    >
                      {expiryLabel(ex)}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {data?.source === 'simulated' && (
            <div className="notice notice-info">
              <Icon name="alert-circle" size={16} />
              Premiums are simulated with the Black-Scholes model from the live index level. Open interest and volume are illustrative.
            </div>
          )}
          {message && (
            <div className="notice notice-error" role="alert">
              <Icon name="alert-circle" size={16} /> {message}
            </div>
          )}

          <div className="card card-flush">
            <div className="opt-scroll" ref={scrollRef}>
              <table className="table opt-table">
                <thead>
                  <tr>
                    <th className="num">OI</th>
                    <th className="num">Volume</th>
                    <th className="num">IV</th>
                    <th className="num">Call LTP</th>
                    <th className="opt-strike-col">Strike</th>
                    <th className="num">Put LTP</th>
                    <th className="num">IV</th>
                    <th className="num">Volume</th>
                    <th className="num">OI</th>
                  </tr>
                </thead>
                <tbody>
                  {!data && !message && (
                    <tr><td colSpan={9}>Loading...</td></tr>
                  )}
                  {data?.rows.map((r) => {
                    const isAtm = r.strike === data.atmStrike;
                    return (
                      <tr key={r.strike} ref={isAtm ? atmRef : undefined} className={isAtm ? 'opt-atm' : ''}>
                        <td className={`num${r.strike < data.spot ? ' opt-itm' : ''}`}>{compact(r.ce.oi)}</td>
                        <td className={`num${r.strike < data.spot ? ' opt-itm' : ''}`}>{compact(r.ce.volume)}</td>
                        <td className={`num${r.strike < data.spot ? ' opt-itm' : ''}`}>{r.ce.iv.toFixed(1)}</td>
                        <td className={`num${r.strike < data.spot ? ' opt-itm' : ''}`}>{priceButton(r.ce, r.strike, 'CE')}</td>
                        <td className="opt-strike-col"><b>{r.strike}</b></td>
                        <td className={`num${r.strike > data.spot ? ' opt-itm' : ''}`}>{priceButton(r.pe, r.strike, 'PE')}</td>
                        <td className={`num${r.strike > data.spot ? ' opt-itm' : ''}`}>{r.pe.iv.toFixed(1)}</td>
                        <td className={`num${r.strike > data.spot ? ' opt-itm' : ''}`}>{compact(r.pe.volume)}</td>
                        <td className={`num${r.strike > data.spot ? ' opt-itm' : ''}`}>{compact(r.pe.oi)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <aside className="opt-side">
          {contract ? (
            <OptionTicket
              key={contract.symbol}
              contract={contract}
              onOrderPlaced={refreshBalance}
              onClose={() => setContract(null)}
            />
          ) : (
            <div className="card empty">
              <Icon name="activity" size={32} />
              Click a call or put price in the chain to open the order ticket.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

export default OptionChain;