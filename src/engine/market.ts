import { allowedMarketUrl } from './allowlist';
import { TF_MS } from './format';
import type { Candle, DepthBook, FundingPoint, SymbolSpec, Ticker, Timeframe } from './types';

const HOSTS = ['https://fapi.binance.com', 'https://www.binance.com'];
let hostIndex = 0;
const deadHosts = new Set<string>();

export interface DesktopBridge {
  lab?: (cmd: Record<string,unknown>)=>Promise<any>;
  labSettings?: (settings:import('../research/core').Limits)=>void;
  fetchMarket?: (url: string) => Promise<{ ok: boolean; status: number; body: string }>;
  setProxy?: (url: string) => Promise<{ ok: boolean; error?: string; route?: string }>;
  loadState?: () => string | null;
  saveState?: (json: string) => void;
  minimize?: () => void;
  maximize?: () => void;
  close?: () => void;
  paths?: () => Promise<{ userData: string }>;
}

export function desktop(): DesktopBridge | undefined {
  return (globalThis as { desktop?: DesktopBridge }).desktop;
}

export async function marketGet(path: string): Promise<{ data: unknown; ms: number; host: string }> {
  const errors: string[] = [];
  const ordered = [0, 1]
    .map((i) => HOSTS[(hostIndex + i) % HOSTS.length])
    .filter((host) => !deadHosts.has(host));
  const hosts = ordered.length ? ordered : [...HOSTS];
  for (const host of hosts) {
    const url = host + path;
    if (!allowedMarketUrl(url)) throw new Error('拒绝的行情地址');
    const t0 = performance.now();
    try {
      const bridge = desktop();
      if (bridge?.fetchMarket) {
        const res = await bridge.fetchMarket(url);
        if (!res.ok) throw new Error(String(res.status || '网络错误'));
        hostIndex = HOSTS.indexOf(host);
        deadHosts.delete(host);
        return { data: JSON.parse(res.body), ms: performance.now() - t0, host };
      }
      const res = await fetch(url, { method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(String(res.status));
      hostIndex = HOSTS.indexOf(host);
      deadHosts.delete(host);
      return { data: await res.json(), ms: performance.now() - t0, host };
    } catch (err) {
      if(err instanceof Error && ['451','403'].includes(err.message)) throw new Error('HTTP '+err.message);
      deadHosts.add(host);
      errors.push(`${host} ${err instanceof Error ? err.message : '失败'}`);
    }
  }
  throw new Error(errors.join('；'));
}

export function parseKlines(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => {
    const r = row as (string | number)[];
    const tb = Number(r[9]);
    return {
      t: Number(r[0]),
      o: Number(r[1]),
      h: Number(r[2]),
      l: Number(r[3]),
      c: Number(r[4]),
      v: Number(r[5]),
      ...(Number.isFinite(tb) ? { tb } : {}),
    };
  });
}

export function aggregate(candles: Candle[], bucketMs: number): Candle[] {
  const out: Candle[] = [];
  let cur: (Candle & { b: number }) | null = null;
  for (const c of candles) {
    const b = Math.floor(c.t / bucketMs);
    if (!cur || cur.b !== b) {
      if (cur) out.push({ t: cur.t, o: cur.o, h: cur.h, l: cur.l, c: cur.c, v: cur.v });
      cur = { b, t: b * bucketMs, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v };
    } else {
      cur.h = Math.max(cur.h, c.h);
      cur.l = Math.min(cur.l, c.l);
      cur.c = c.c;
      cur.v += c.v;
    }
  }
  if (cur) out.push({ t: cur.t, o: cur.o, h: cur.h, l: cur.l, c: cur.c, v: cur.v });
  return out;
}

interface RawSymbol {
  symbol: string;
  status: string;
  contractType: string;
  underlyingType: string;
  baseAsset: string;
  pricePrecision: number;
  quantityPrecision: number;
  filters: { filterType: string; tickSize?: string; stepSize?: string; minQty?: string; notional?: string }[];
}

export function parseExchangeInfo(raw: unknown, leverage: Record<string, number>, crypto: readonly string[] = ['BTCUSDT', 'ETHUSDT']): SymbolSpec[] {
  const symbols = (raw as { symbols?: RawSymbol[] }).symbols || [];
  const rows: SymbolSpec[] = [];
  for (const s of symbols) {
    if (s.status !== 'TRADING') continue;
    let group: SymbolSpec['group'] | null = null;
    if (crypto.includes(s.symbol) && s.contractType === 'PERPETUAL') group = 'crypto';
    else if (s.contractType === 'TRADIFI_PERPETUAL' && s.underlyingType === 'EQUITY') group = 'us';
    else if (s.contractType === 'TRADIFI_PERPETUAL' && s.underlyingType === 'KR_EQUITY') group = 'kr';
    if (!group) continue;
    const tick = s.filters.find((f) => f.filterType === 'PRICE_FILTER');
    const lot = s.filters.find((f) => f.filterType === 'LOT_SIZE');
    const minN = s.filters.find((f) => f.filterType === 'MIN_NOTIONAL');
    rows.push({
      symbol: s.symbol,
      base: s.baseAsset,
      group,
      underlyingType: s.underlyingType,
      contractType: s.contractType,
      pricePrecision: s.pricePrecision,
      quantityPrecision: s.quantityPrecision,
      tickSize: Number(tick?.tickSize || 0.01),
      stepSize: Number(lot?.stepSize || 0.01),
      minQty: Number(lot?.minQty || 0.01),
      minNotional: Number(minN?.notional || 5),
      maxLeverage: leverage[s.symbol] || 10,
    });
  }
  rows.sort((a, b) => a.group.localeCompare(b.group) || a.symbol.localeCompare(b.symbol));
  return rows;
}

export function parseTickers(raw: unknown): Ticker[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => {
    const r = row as { symbol: string; lastPrice: string; priceChangePercent: string; highPrice: string; lowPrice: string; quoteVolume: string };
    return {
      symbol: r.symbol,
      last: Number(r.lastPrice),
      changePct: Number(r.priceChangePercent),
      high: Number(r.highPrice),
      low: Number(r.lowPrice),
      quoteVolume: Number(r.quoteVolume),
    };
  });
}

export function parseDepth(raw: unknown): DepthBook {
  const d = raw as { bids?: [string, string][]; asks?: [string, string][]; T?: number };
  const map = (rows: [string, string][] | undefined) => (rows || []).map(([p, q]) => ({ price: Number(p), qty: Number(q) }));
  return { bids: map(d.bids), asks: map(d.asks), ts: d.T || Date.now() };
}

export async function fetchKlines(symbol: string, tf: Timeframe, limit = 500): Promise<Candle[]> {
  const interval = tf === '1d' ? '1d' : tf;
  const { data } = await marketGet(`/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`);
  return parseKlines(data);
}

export async function fetchFunding(symbol: string, start: number, end: number): Promise<FundingPoint[]> {
  const points: FundingPoint[] = [];
  let cursor = start;
  while (cursor <= end) {
    const { data } = await marketGet(`/fapi/v1/fundingRate?symbol=${symbol}&startTime=${cursor}&endTime=${end}&limit=1000`);
    if (!Array.isArray(data)) throw new Error('资金结算格式异常');
    let latest = cursor - 1;
    for (const row of data) {
      const t = Number(row.fundingTime);
      const rate = Number(row.fundingRate);
      const markPrice = Number(row.markPrice);
      if (!Number.isSafeInteger(t) || t < cursor || t > end || !Number.isFinite(rate)) continue;
      points.push({ t, rate, markPrice: Number.isFinite(markPrice) && markPrice > 0 ? markPrice : undefined });
      latest = Math.max(latest, t);
    }
    if (data.length < 1000) break;
    if (latest < cursor) throw new Error('资金结算分页未推进');
    cursor = latest + 1;
  }
  return points.sort((a, b) => a.t - b.t);
}

export function bucket(tf: Timeframe): number {
  return TF_MS[tf];
}
