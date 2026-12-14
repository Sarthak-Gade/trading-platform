import { useState } from 'react';
import { inr } from './format';
import type { Position } from './Positions';

export interface ExitChoice {
  orderType: 'market' | 'limit';
  price?: number; // only for limit
  qty: number; // shares or contracts to sell (a multiple of the lot size for options)
}

interface Props {
  position: Position;
  ltp: number | null;
  busy: boolean;
  error: string;
  onSubmit: (choice: ExitChoice) => void;
  onCancel: () => void;
}

// Small pop-up that asks how to exit: at the market price now, or with a limit order that waits for a price
function ExitDialog({ position, ltp, busy, error, onSubmit, onCancel }: Props) {
  const [orderType, setOrderType] = useState<'market' | 'limit'>('market');

  // Options sell in whole lots; shares sell one at a time
  const isOption = position.instrument.type === 'OPTION';
  const unit = isOption ? Math.max(position.instrument.lotSize ?? 1, 1) : 1;
  const maxUnits = Math.floor(position.netQty / unit); // lots for options, shares otherwise
  const [units, setUnits] = useState(String(maxUnits)); // starts at "sell everything"
  const unitsNum = Number(units);
  const unitsInvalid = !Number.isInteger(unitsNum) || unitsNum < 1 || unitsNum > maxUnits;
  const qty = unitsNum * unit;
  const [price, setPrice] = useState(ltp !== null ? ltp.toFixed(2) : '');

  const priceNum = Number(price);
  const limitInvalid = orderType === 'limit' && (!Number.isFinite(priceNum) || priceNum <= 0);
  const label = isOption ? 'lot' : 'share';

  return (
    <div className="dlg-backdrop" onClick={onCancel}>
      <div className="dlg card" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Exit {position.instrument.symbol}</h3>
        <p className="muted" style={{ marginTop: 0 }}>
          You hold {position.netQty} ({position.productType})
          {isOption && <> = {maxUnits} {maxUnits === 1 ? 'lot' : 'lots'} of {unit}</>}.
          {ltp !== null && <> Last price {inr(ltp)}.</>}
        </p>

        <div className="field">
          <label htmlFor="exit-qty">{isOption ? 'Lots to sell' : 'Quantity to sell'}</label>
          <div className="dlg-qty">
            <button
              type="button"
              className="btn btn-sm"
              disabled={unitsNum <= 1 || !Number.isFinite(unitsNum)}
              onClick={() => setUnits(String(Math.max(1, unitsNum - 1)))}
            >
              −
            </button>
            <input
              id="exit-qty"
              className="input"
              type="number"
              step="1"
              min="1"
              max={maxUnits}
              value={units}
              onChange={(e) => setUnits(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={unitsNum >= maxUnits}
              onClick={() => setUnits(String(Math.min(maxUnits, (Number.isFinite(unitsNum) ? unitsNum : 0) + 1)))}
            >
              +
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setUnits(String(maxUnits))}>
              All
            </button>
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            {isOption ? `Selling ${qty} contracts (${unitsNum || 0} × ${unit}).` : `Selling ${unitsNum || 0} ${label}${unitsNum === 1 ? '' : 's'}.`}
            {!unitsInvalid && unitsNum < maxUnits && <> {position.netQty - qty} will stay open.</>}
          </div>
        </div>

        <div className="dlg-tabs">
          <button
            type="button"
            className={`btn btn-sm ${orderType === 'market' ? 'btn-primary' : ''}`}
            onClick={() => setOrderType('market')}
          >
            Market
          </button>
          <button
            type="button"
            className={`btn btn-sm ${orderType === 'limit' ? 'btn-primary' : ''}`}
            onClick={() => setOrderType('limit')}
          >
            Limit
          </button>
        </div>

        {orderType === 'limit' ? (
          <div className="field">
            <label htmlFor="exit-price">Limit price (₹)</label>
            <input
              id="exit-price"
              className="input"
              type="number"
              step="0.05"
              min="0"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              The order waits and sells when the price reaches this level or higher. It works when the market is closed
              too, and fires after it opens.
            </div>
          </div>
        ) : (
          <div className="muted" style={{ fontSize: 12, marginBottom: 12 }}>
            Sells immediately at the current market price. Only works while the market is open.
          </div>
        )}

        {error && <div className="notice notice-error">{error}</div>}

        <div className="dlg-actions">
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy || limitInvalid || unitsInvalid}
            onClick={() => onSubmit(orderType === 'limit' ? { orderType, price: priceNum, qty } : { orderType, qty })}
          >
            {busy ? 'Placing…' : orderType === 'limit' ? 'Place limit exit' : unitsNum === maxUnits ? 'Exit at market' : 'Sell at market'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ExitDialog;