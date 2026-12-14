import { useEffect, useState } from 'react';
import { useAuth } from './context/AuthContext';
import { apiFetch } from './api';
import { inr } from './format';
import { useLiveQuote } from './hooks';
import type { Charges } from './types';
import Icon from './Icon';

export interface OptionContract {
  indexKey: string;
  expiry: string; // YYYY-MM-DD
  strike: number;
  side: 'CE' | 'PE';
  symbol: string;
  lotSize: number;
  ltp: number;
}

interface Props {
  contract: OptionContract;
  onOrderPlaced: () => void;
  onClose: () => void;
}

// The page gives this component a new key for every contract, so each contract starts with a fresh form
function OptionTicket({ contract, onOrderPlaced, onClose }: Props) {
  const { token } = useAuth();
  const [instrumentId, setInstrumentId] = useState<string | null>(null);
  const [prepError, setPrepError] = useState('');
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [productType, setProductType] = useState<'MIS' | 'NRML'>('MIS');
  const [orderType, setOrderType] = useState<'market' | 'limit'>('market');
  const [lots, setLots] = useState(1);
  const [limitPrice, setLimitPrice] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [chargesResult, setChargesResult] = useState<{ key: string; data: Charges } | null>(null);

  const label = `${contract.indexKey} ${contract.strike} ${contract.side}`;
  const maxLots = Math.max(1, Math.floor(100000 / contract.lotSize));
  const qty = lots * contract.lotSize;

  // Make sure the contract exists as a tradable instrument (the server creates it the first time)
  useEffect(() => {
    let cancelled = false;
    apiFetch('/api/options/instrument', token, {
      method: 'POST',
      body: JSON.stringify({
        indexKey: contract.indexKey,
        expiry: contract.expiry,
        strike: contract.strike,
        side: contract.side,
      }),
    })
      .then((res: { id: string }) => {
        if (!cancelled) setInstrumentId(res.id);
      })
      .catch((err) => {
        if (!cancelled) setPrepError(err instanceof Error ? err.message : 'Could not open this contract');
      });
    return () => {
      cancelled = true;
    };
  }, [token, contract.indexKey, contract.expiry, contract.strike, contract.side]);

  const { quote, error: quoteError } = useLiveQuote(instrumentId);
  const livePrice = quote?.price ?? contract.ltp;
  const marketClosed = quote !== null && quote.marketState !== null && quote.marketState !== 'REGULAR';

  const limitValue = Number(limitPrice);
  const effectivePrice = orderType === 'market' ? livePrice : limitValue;
  const priceIsValid = Number.isFinite(effectivePrice) && effectivePrice > 0;

  // A breakdown only shows while it still matches the current inputs
  const chargesKey = `${contract.symbol}|${side}|${productType}|${qty}|${effectivePrice}`;
  const charges = priceIsValid && chargesResult?.key === chargesKey ? chargesResult.data : null;

  // The server works out the charges, so the formula lives in one place only
  useEffect(() => {
    if (!priceIsValid) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      apiFetch(
        `/api/charges/estimate?direction=${side}&productType=${productType}&quantity=${qty}&price=${effectivePrice}&isOption=true`,
        token
      )
        .then((data: Charges) => {
          if (!cancelled) setChargesResult({ key: chargesKey, data });
        })
        .catch(() => {
          // No breakdown if the estimate fails; the order itself is unaffected
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [side, productType, qty, effectivePrice, priceIsValid, chargesKey, token]);

  // Changing anything starts a fresh order, so the note about the previous one goes away
  const clearNotes = () => {
    setMessage('');
    setError('');
  };

  const setLotCount = (value: number) => {
    clearNotes();
    setLots(Math.min(maxLots, Math.max(1, Math.floor(value) || 1)));
  };

  const chooseLimit = () => {
    clearNotes();
    setOrderType('limit');
    if (!limitPrice) setLimitPrice(livePrice.toFixed(2));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    if (!instrumentId) {
      setError('This contract is still being prepared. Try again in a moment.');
      return;
    }
    if (!priceIsValid) {
      setError('Enter a valid limit price');
      return;
    }

    setSubmitting(true);
    try {
      const order = await apiFetch('/api/orders', token, {
        method: 'POST',
        body: JSON.stringify({
          instrumentId,
          type: side,
          orderType,
          productType,
          qty,
          // Market orders are priced by the server from the live quote, so no price is sent
          ...(orderType === 'limit' ? { orderPrice: limitValue } : {}),
          validity: 'DAY',
        }),
      });

      if (order.trade) {
        setMessage(
          `${side === 'buy' ? 'Bought' : 'Sold'} ${lots} lot${lots > 1 ? 's' : ''} (${qty}) of ${label} at ${inr(
            Number(order.trade.pricePerShare)
          )}`
        );
      } else {
        setMessage(
          `Limit order placed: it will ${side === 'buy' ? 'buy' : 'sell'} ${qty} of ${label} when the price ${
            side === 'buy' ? 'falls to' : 'rises to'
          } ${inr(limitValue)} or better`
        );
      }
      onOrderPlaced();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Order failed');
    } finally {
      setSubmitting(false);
    }
  };

  const total = charges
    ? side === 'buy'
      ? charges.tradeValue + charges.totalCharges
      : charges.tradeValue - charges.totalCharges
    : null;

  return (
    <form className="card ticket" onSubmit={handleSubmit}>
      <div className="ticket-sym">
        <div className="row">
          <span className="symbol-chip">{contract.side}</span>
          <div>
            <div className="strong">{label}</div>
            <div className="muted" style={{ fontSize: 12 }}>
              {quote ? `LTP ${inr(quote.price)}` : quoteError ? 'Price unavailable' : `LTP ${inr(contract.ltp)}`}
              {' · '}Lot size {contract.lotSize}
            </div>
          </div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close order ticket">
          <Icon name="x" size={14} />
        </button>
      </div>

      {prepError && (
        <div className="notice notice-error" role="alert">
          <Icon name="alert-circle" size={16} /> {prepError}
        </div>
      )}

      <div className="seg" role="tablist" aria-label="Buy or sell">
        <button type="button" className={`seg-btn${side === 'buy' ? ' active buy' : ''}`} onClick={() => {
            clearNotes();
            setSide('buy');
          }}>
          Buy
        </button>
        <button type="button" className={`seg-btn${side === 'sell' ? ' active sell' : ''}`} onClick={() => {
            clearNotes();
            setSide('sell');
          }}>
          Sell
        </button>
      </div>

      {side === 'sell' && (
        <div className="notice notice-info">
          <Icon name="alert-circle" size={16} />
          You can sell only contracts you already hold (selling to close). Writing options is not available yet.
        </div>
      )}

      <div className="field">
        <span className="label">Product</span>
        <div className="seg">
          <button type="button" className={`seg-btn${productType === 'MIS' ? ' active' : ''}`} onClick={() => {
              clearNotes();
              setProductType('MIS');
            }} title="Intraday">
            MIS
          </button>
          <button type="button" className={`seg-btn${productType === 'NRML' ? ' active' : ''}`} onClick={() => {
              clearNotes();
              setProductType('NRML');
            }} title="Carry forward">
            NRML
          </button>
        </div>
      </div>

      <div className="field">
        <span className="label">Order type</span>
        <div className="seg">
          <button type="button" className={`seg-btn${orderType === 'market' ? ' active' : ''}`} onClick={() => {
              clearNotes();
              setOrderType('market');
            }}>
            Market
          </button>
          <button type="button" className={`seg-btn${orderType === 'limit' ? ' active' : ''}`} onClick={chooseLimit}>
            Limit
          </button>
        </div>
      </div>

      <div className="two-col">
        <div className="field">
          <label className="label" htmlFor="opt-lots">Lots ({qty} qty)</label>
          <div className="stepper">
            <button type="button" aria-label="Decrease lots" onClick={() => setLotCount(lots - 1)}>
              <Icon name="minus" size={14} />
            </button>
            <input
              id="opt-lots"
              className="input"
              type="number"
              min={1}
              step={1}
              value={lots}
              onChange={(e) => setLotCount(Number(e.target.value))}
            />
            <button type="button" aria-label="Increase lots" onClick={() => setLotCount(lots + 1)}>
              <Icon name="plus" size={14} />
            </button>
          </div>
        </div>
        <div className="field">
          <label className="label" htmlFor="opt-price">{orderType === 'market' ? 'Price (live)' : 'Limit price (₹)'}</label>
          {orderType === 'market' ? (
            <input id="opt-price" className="input" disabled value={livePrice.toFixed(2)} />
          ) : (
            <input
              id="opt-price"
              className="input"
              type="number"
              min={0}
              step="0.05"
              value={limitPrice}
              onChange={(e) => {
                clearNotes();
                setLimitPrice(e.target.value);
              }}
            />
          )}
        </div>
      </div>

      <div className="chips">
        {[1, 2, 5, 10, 20].map((n) => (
          <button key={n} type="button" className="chip" onClick={() => setLotCount(n)}>
            {n} lot{n > 1 ? 's' : ''}
          </button>
        ))}
        {orderType === 'limit' && (
          <button type="button" className="chip" onClick={() => {
              clearNotes();
              setLimitPrice(livePrice.toFixed(2));
            }}>
            Use LTP
          </button>
        )}
      </div>

      {marketClosed && (
        <div className="notice notice-info">
          <Icon name="alert-circle" size={16} />
          {orderType === 'market'
            ? 'The market is closed. Market orders cannot execute now. Use a limit order and it will wait for the open.'
            : 'The market is closed. This order will be placed and can execute only once the market opens.'}
        </div>
      )}

      {charges ? (
        <details className="charges">
          <summary>
            <span>
              {side === 'buy' ? 'You pay about' : 'You receive about'} <b>{inr(total ?? 0)}</b>
            </span>
            <Icon name="chevron-down" size={16} />
          </summary>
          <div className="charges-body">
            <ChargeRow label="Premium value" value={charges.tradeValue} />
            <ChargeRow label="Brokerage" value={charges.brokerage} />
            <ChargeRow label="STT" value={charges.stt} />
            <ChargeRow label="Exchange charges" value={charges.exchangeCharges} />
            <ChargeRow label="SEBI fee" value={charges.sebiCharges} />
            <ChargeRow label="GST" value={charges.gst} />
            <ChargeRow label="Stamp duty" value={charges.stampDuty} />
            <div className="charges-row total">
              <span>Total charges</span>
              <span>{inr(charges.totalCharges)}</span>
            </div>
          </div>
        </details>
      ) : (
        <div className="charges">
          <div className="charges-body" style={{ borderTop: 'none', padding: '11px 14px', color: 'var(--muted)' }}>
            {quoteError || 'Charges appear once the price is known.'}
          </div>
        </div>
      )}

      {error && (
        <div className="notice notice-error" role="alert">
          <Icon name="alert-circle" size={16} /> {error}
        </div>
      )}
      {message && (
        <div className="notice notice-success" role="status">
          <Icon name="check-circle" size={16} /> {message}
        </div>
      )}

      <button
        type="submit"
        className={`btn btn-lg btn-block ${side === 'buy' ? 'btn-buy' : 'btn-sell'}`}
        disabled={submitting || !priceIsValid || !instrumentId}
      >
        {submitting ? 'Placing order…' : `${side === 'buy' ? 'Buy' : 'Sell'} ${lots} lot${lots > 1 ? 's' : ''} of ${label}`}
      </button>
    </form>
  );
}

function ChargeRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="charges-row">
      <span>{label}</span>
      <span>{inr(value)}</span>
    </div>
  );
}

export default OptionTicket;