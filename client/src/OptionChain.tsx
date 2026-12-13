import { useEffect, useRef, useState } from 'react';
import { useAuth } from './context/AuthContext';
import { apiFetch } from './api';
import { inr } from './format';
import Icon from './Icon';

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

const REFRESH_MS = 10_000;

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

function OptionChain() {
  const { token } = useAuth();

  const [indices, setIndices] = useState<OptionIndex[]>([]);
  const [selectedKey, setSelectedKey] = useState('NIFTY');
  const [expiry, setExpiry] = useState<string | null>(null);
  const [chain, setChain] = useState<OptionChainData | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const atmRef = useRef<HTMLTableRowElement | null>(null);

  // Which indices have options
  useEffect(() => {
    if (!token) return;
    apiFetch('/api/options/indices', token)
      .then((res: { indices: OptionIndex[] }) => setIndices(res.indices))
      .catch(() => undefined);
  }, [token]);

  // The chain for the chosen index and expiry, refreshed every 10 seconds
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const load = () => {
      const query = expiry ? `?expiry=${encodeURIComponent(expiry)}` : '';
      apiFetch(`/api/options/${encodeURIComponent(selectedKey)}/chain${query}`, token)
        .then((res: OptionChainData) => {
          if (cancelled) return;
          setChain(res);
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
    return () => {
      cancelled = true;
      clearInterval(timer);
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
  };

    return (
    <div className="page page-wide">
      <div className="page-head">
        <div>
          <h1>Option chain</h1>
          <p>Pick an index and expiry to see every call and put around the current index level.</p>
        </div>
      </div>

      <div className="opt-main">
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
              <span className={`badge ${data.source === 'nse' ? 'badge-green' : 'badge-amber'}`}>
                {data.source === 'nse' ? 'Live NSE data' : 'Simulated prices'}
              </span>
            )}
          </div>

          {data && (
            <div className="opt-summary">
              <div>
                <span className="muted">Spot</span>
                <b>{inr(data.spot)}</b>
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
                    onClick={() => setExpiry(ex)}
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
                      <td className={`num${r.strike < data.spot ? ' opt-itm' : ''}`}><span className="opt-price">{inr(r.ce.ltp)}</span></td>
                      <td className="opt-strike-col"><b>{r.strike}</b></td>
                      <td className={`num${r.strike > data.spot ? ' opt-itm' : ''}`}><span className="opt-price">{inr(r.pe.ltp)}</span></td>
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
      </div>
    </div>
  );
}

export default OptionChain;