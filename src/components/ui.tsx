import { useSyncExternalStore } from 'react';
import { fmt, symbolView } from '../engine/format';
import { candlesOf, changePct, specOf, subscribe, getState } from '../state/store';
import { Spark } from './charts';

export function useApp() {
  return useSyncExternalStore(subscribe, getState, getState);
}

export function Sym({ symbol, compact = false }: { symbol: string; compact?: boolean }) {
  const spec = specOf(symbol);
  const v = symbolView(symbol, spec.group);
  return (
    <div className="sym">
      <span className={`ic k-${spec.group}`}>{v.icon}</span>
      <div>
        <b>{v.name}</b>
        {compact ? null : <small>{v.sub}</small>}
      </div>
    </div>
  );
}

export function Big({ value, digits = 2, sign = false }: { value: number; digits?: number; sign?: boolean }) {
  const neg = value < 0;
  const [i, d] = Math.abs(value).toFixed(digits).split('.');
  const prefix = sign ? (neg ? '−' : value > 0 ? '+' : '') : neg ? '−' : '';
  const cls = sign ? (neg ? 'down' : value > 0 ? 'up' : '') : '';
  return (
    <div className={`big num ${cls}`}>
      {prefix}
      {Number(i).toLocaleString('en-US')}
      {d ? <small>.{d}</small> : null}
    </div>
  );
}

export function Pct({ value }: { value: number }) {
  const up = value >= 0;
  return (
    <span className={up ? 'up' : 'down'}>
      {up ? '▲ +' : '▼ −'}
      {Math.abs(value).toFixed(2)}%
    </span>
  );
}

export function Money({ value, digits = 2 }: { value: number; digits?: number }) {
  const neg = value < 0;
  return <span className={`num ${neg ? 'down' : value > 0 ? 'up' : ''}`}>{neg ? '−' : value > 0 ? '+' : ''}{fmt(Math.abs(value), digits)}</span>;
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (id: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={o.id} className={o.id === value ? 'on' : ''} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function WatchSpark({ symbol }: { symbol: string }) {
  const cs = candlesOf(symbol, '1h').slice(-36).map((c) => c.c);
  const up = cs.length > 1 ? cs[cs.length - 1] >= cs[0] : changePct(symbol) >= 0;
  return <Spark values={cs} up={up} />;
}

export function Pill({ kind, children }: { kind: 'up' | 'down' | 'n' | 'a'; children: string }) {
  return <span className={`pill ${kind}`}>{children}</span>;
}
