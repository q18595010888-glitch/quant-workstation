import type { Group, SymbolSpec } from './types';

export const STARTING_WALLET = 10_000;
export const TAKER_FEE = 0.0005;
export const MAKER_FEE = 0.0002;
export const DEFAULT_SLIPPAGE = 0.0002;
export const DEFAULT_RISK_USDT = 5;

export const TF_MS = {
  '1m': 60 * 1000,
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '4h': 4 * 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
} as const;

export const DEFAULT_WATCH = [
  'BTCUSDT',
  'ETHUSDT',
  'NVDAUSDT',
  'MUUSDT',
  'TSLAUSDT',
  'QQQUSDT',
  'SKHYNIXUSDT',
  'SAMSUNGUSDT',
] as const;

const NAMES: Record<string, [string, string]> = {
  BTCUSDT: ['BTC', '比特币永续'],
  ETHUSDT: ['ETH', '以太坊永续'],
  NVDAUSDT: ['NVDA', '英伟达 · 美股合约'],
  TSLAUSDT: ['TSLA', '特斯拉 · 美股合约'],
  MUUSDT: ['MU', '美光 · 美股合约'],
  QQQUSDT: ['QQQ', '纳指100 · 美股合约'],
  SKHYNIXUSDT: ['海力士', 'SKHYNIX · 韩股合约'],
  SAMSUNGUSDT: ['三星', 'SAMSUNG · 韩股合约'],
};

export function fmt(x: number, d = 2): string {
  if (!Number.isFinite(x)) return '—';
  return x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function fmtSigned(x: number, d = 2): string {
  if (!Number.isFinite(x)) return '—';
  if (x < 0) return '−' + fmt(Math.abs(x), d);
  if (x > 0) return '+' + fmt(x, d);
  return fmt(0, d);
}

export function floorToStep(value: number, step: number): number {
  if (!(step > 0) || !Number.isFinite(value)) return value;
  const n = Math.floor(value / step + 1e-8) * step;
  const decimals = Math.min(8, (step.toString().split('.')[1] || '').length);
  return Number(n.toFixed(decimals));
}

export function roundToTick(value: number, tick: number): number {
  if (!(tick > 0) || !Number.isFinite(value)) return value;
  const n = Math.round(value / tick) * tick;
  const decimals = Math.min(8, (tick.toString().split('.')[1] || '').length);
  return Number(n.toFixed(decimals));
}

export function priceDigits(spec?: { tickSize: number } | null): number {
  if (!spec || !(spec.tickSize > 0)) return 2;
  const d = (spec.tickSize.toString().split('.')[1] || '').length;
  return Math.min(5, Math.max(2, d));
}

export function bj(ms: number) {
  const d = new Date(ms + 8 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  const weeks = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return {
    date: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`,
    hm: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`,
    hms: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`,
    week: weeks[d.getUTCDay()],
    short: `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`,
    clock: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${weeks[d.getUTCDay()]} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`,
  };
}

export function bjMidnight(now = Date.now()): number {
  const off = 8 * 3600_000;
  const local = now + off;
  return local - (local % 86_400_000) - off;
}

export function iconOf(name: string): string {
  if (/^[A-Za-z0-9]+$/.test(name)) return name.length > 2 ? name.slice(0, 1) : name.slice(0, 3);
  return name.slice(0, 1);
}

export function symbolView(symbol: string, group?: Group) {
  const known = NAMES[symbol];
  const base = known?.[0] || symbol.replace(/USDT$/, '');
  const sub =
    known?.[1] ||
    (group === 'kr' ? `${base} · 韩股合约` : group === 'crypto' ? `${base} 永续` : `${base} · 美股合约`);
  return { name: base, sub, icon: iconOf(base), group: group || 'us' };
}

export function fallbackSpec(symbol: string): SymbolSpec {
  const crypto = symbol === 'BTCUSDT' || symbol === 'ETHUSDT';
  return {
    symbol,
    base: symbol.replace(/USDT$/, ''),
    group: crypto ? 'crypto' : 'us',
    underlyingType: crypto ? 'COIN' : 'EQUITY',
    contractType: crypto ? 'PERPETUAL' : 'TRADIFI_PERPETUAL',
    pricePrecision: 2,
    quantityPrecision: crypto ? 3 : 2,
    tickSize: symbol === 'BTCUSDT' ? 0.1 : 0.01,
    stepSize: symbol === 'BTCUSDT' ? 0.001 : symbol === 'ETHUSDT' ? 0.001 : 0.01,
    minQty: symbol === 'BTCUSDT' || symbol === 'ETHUSDT' ? 0.001 : 0.01,
    minNotional: crypto ? 50 : 5,
    maxLeverage: 10,
  };
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}
