import { useCallback, useEffect, useState } from 'react';
import { useAuth } from './context/AuthContext';
import { apiFetch } from './api';
import { inr, signedInr, signedPct, tone } from './format';
import { useQuotes } from './hooks';
import { useBalance } from './context/BalanceContext';
import Holdings, { type Holding } from './Holdings';
import Positions, { type Position } from './Positions';
import ExitDialog, { type ExitChoice } from './ExitDialog';
import Icon from './Icon';

function Portfolio() {
  const { token } = useAuth();
  const [holdings, setHoldings] = useState<Holding[] | null>(null);
  const [positions, setPositions] = useState<Position[] | null>(null);
  const [error, setError] = useState('');

  const { refresh: refreshBalance } = useBalance();
  const [exitingId, setExitingId] = useState<string | null>(null);
  const [exitMsg, setExitMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Loads holdings and positions. Also used after an exit to show the new state.
  const load = useCallback(() => {
    apiFetch('/api/me/holdings', token)
      .then(setHoldings)
      .catch(() => setError('Could not load holdings'));
    apiFetch('/api/me/positions', token)
      .then(setPositions)
      .catch(() => setError('Could not load positions'));
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  // Exit = sell the whole open quantity, in the same product it was bought in.
  // The dialog lets the user pick market (needs open market) or limit (can wait for the price).
  const [exitTarget, setExitTarget] = useState<Position | null>(null);
  const [exitError, setExitError] = useState('');

  function openExit(p: Position) {
    setExitError('');
    setExitMsg(null);
    setExitTarget(p);
  }

  async function submitExit(p: Position, choice: ExitChoice) {
    setExitingId(p.id);
    setExitError('');
    try {
      await apiFetch('/api/orders', token, {
        method: 'POST',
        body: JSON.stringify({
          instrumentId: p.instrument.id,
          type: 'sell',
          orderType: choice.orderType,
          productType: p.productType,
          qty: choice.qty,
          validity: 'DAY',
          ...(choice.orderType === 'limit' ? { orderPrice: choice.price } : {}),
        }),
      });
      setExitTarget(null);
      setExitMsg({
        ok: true,
        text:
          choice.orderType === 'limit'
            ? `Limit order placed to sell ${choice.qty} of ${p.instrument.symbol}. It sells when the price reaches ${choice.price}. See it under Orders.`
            : choice.qty === p.netQty ? `Exited ${p.instrument.symbol}.` : `Sold ${choice.qty} of ${p.instrument.symbol}; ${p.netQty - choice.qty} still open.`,
      });
      load();
      void refreshBalance();
    } catch (e) {
      setExitError(e instanceof Error ? e.message : 'Could not exit this position');
    } finally {
      setExitingId(null);
    }
  }

  const ids = [...(holdings ?? []), ...(positions ?? [])].map((x) => x.instrument.id);
  const quotes = useQuotes(ids);

  const invested = (holdings ?? []).reduce((s, h) => s + Number(h.investedValue), 0);
  const current = (holdings ?? []).reduce((s, h) => {
    const q = quotes[h.instrument.id];
    return s + (q ? q.price * h.qty : Number(h.investedValue));
  }, 0);
  const unrealized = current - invested;
  const unrealizedPct = invested > 0 ? (unrealized / invested) * 100 : 0;
  const realized = (positions ?? []).reduce((s, p) => s + Number(p.realizedPnl), 0);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Portfolio</h1>
          <p>Delivery holdings, intraday positions and your profit and loss, with live prices.</p>
        </div>
      </div>

      {error && (
        <div className="notice notice-error">
          <Icon name="alert-circle" size={16} /> {error}
        </div>
      )}

      <div className="stats">
        <div className="card stat">
          <div>
            <div className="stat-label">Invested</div>
            <div className="stat-value">{inr(invested)}</div>
            <div className="stat-sub">{holdings?.length ?? 0} holdings</div>
          </div>
          <span className="stat-icon blue"><Icon name="briefcase" size={20} /></span>
        </div>
        <div className="card stat">
          <div>
            <div className="stat-label">Current value</div>
            <div className="stat-value">{inr(current)}</div>
            <div className="stat-sub">At live prices</div>
          </div>
          <span className="stat-icon purple"><Icon name="activity" size={20} /></span>
        </div>
        <div className="card stat">
          <div>
            <div className="stat-label">Unrealised P&amp;L</div>
            <div className={`stat-value ${tone(unrealized)}`}>{signedInr(unrealized)}</div>
            <div className={`stat-sub ${tone(unrealized)}`}>{signedPct(unrealizedPct)}</div>
          </div>
          <span className="stat-icon green"><Icon name="trending-up" size={20} /></span>
        </div>
        <div className="card stat">
          <div>
            <div className="stat-label">Realised P&amp;L</div>
            <div className={`stat-value ${tone(realized)}`}>{signedInr(realized)}</div>
            <div className="stat-sub">From closed trades</div>
          </div>
          <span className="stat-icon amber"><Icon name="rupee" size={20} /></span>
        </div>
      </div>

      <div className="card card-flush">
        <div className="card-head">
          <span className="card-title">Holdings</span>
        </div>
        <div style={{ paddingTop: 8 }}>
          {holdings ? <Holdings holdings={holdings} quotes={quotes} /> : <div className="empty">Loading…</div>}
        </div>
      </div>

      <div className="card card-flush">
        <div className="card-head">
          <span className="card-title">Positions</span>
        </div>
        {exitMsg && (
          <div className={`notice ${exitMsg.ok ? 'notice-success' : 'notice-error'}`} style={{ margin: '8px 16px 0' }}>
            {exitMsg.text}
          </div>
        )}
        <div style={{ paddingTop: 8 }}>
          {positions ? <Positions positions={positions} quotes={quotes} onExit={openExit} exitingId={exitingId} /> : <div className="empty">Loading…</div>}
        </div>
      </div>
      {exitTarget && (
        <ExitDialog
          position={exitTarget}
          ltp={quotes[exitTarget.instrument.id]?.price ?? null}
          busy={exitingId === exitTarget.id}
          error={exitError}
          onSubmit={(c) => void submitExit(exitTarget, c)}
          onCancel={() => setExitTarget(null)}
        />
      )}
    </div>
  );
}

export default Portfolio;