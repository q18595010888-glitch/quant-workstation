import { writeFileSync } from 'node:fs';
import { runBacktest } from '../src/engine/backtest';
import { M1_FEE, M1_PRESETS, M1_SHIPPED, M1_SLIPPAGE, strategyById, withParams } from '../src/engine/strategies';
import type { Candle, FundingPoint, SymbolSpec } from '../src/engine/types';

const START = Date.parse('2026-11-29T06:21:00.000Z');
const END = Date.parse('2026-12-13T06:20:00.000Z');
const MIN_BARS = 19_000;
const MIN_QUOTE_VOLUME = 100_000_000;
const MAX_SPREAD_BPS = 2;
const HOSTS = ['https://www.binance.com', 'https://fapi.binance.com'];

async function getJson(path: string): Promise<unknown> {
  let last = 'no host';
  for (const host of HOSTS) {
    const res = await fetch(host + path);
    if (res.ok) return res.json();
    last = `${host} ${res.status}`;
  }
  throw new Error(last);
}

function parseKlines(data: unknown): Candle[] {
  if (!Array.isArray(data)) return [];
  return data.map((row) => {
    const r = row as [number, string, string, string, string, string];
    return { t: r[0], o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]), v: Number(r[5]) };
  });
}

async function klines(symbol: string): Promise<Candle[]> {
  const byTime = new Map<number, Candle>();
  let from = START;
  while (from <= END) {
    const data = await getJson(`/fapi/v1/klines?symbol=${symbol}&interval=1m&limit=1500&startTime=${from}&endTime=${END}`);
    const rows = parseKlines(data).filter((c) => c.t >= START && c.t <= END);
    if (!rows.length) break;
    for (const row of rows) byTime.set(row.t, row);
    const last = rows[rows.length - 1].t;
    const next = last + 60_000;
    if (next <= from || last >= END) break;
    from = next;
  }
  return [...byTime.values()].sort((a, b) => a.t - b.t);
}

async function funding(symbol: string): Promise<FundingPoint[]> {
  const data = await getJson(`/fapi/v1/fundingRate?symbol=${symbol}&startTime=${START}&endTime=${END}&limit=1000`);
  if (!Array.isArray(data)) return [];
  return data.map((row) => {
    const r = row as { fundingTime: number; fundingRate: string };
    return { t: r.fundingTime, rate: Number(r.fundingRate) };
  });
}

interface RawSymbol {
  symbol: string;
  status: string;
  contractType: string;
  quoteAsset: string;
  underlyingType: string;
  baseAsset: string;
  pricePrecision: number;
  quantityPrecision: number;
  filters: { filterType: string; tickSize?: string; stepSize?: string; minQty?: string; notional?: string }[];
}

const info = await getJson('/fapi/v1/exchangeInfo') as { symbols: RawSymbol[] };
const tickers = await getJson('/fapi/v1/ticker/24hr') as { symbol: string; quoteVolume: string }[];
const books = await getJson('/fapi/v1/ticker/bookTicker') as { symbol: string; bidPrice: string; askPrice: string }[];
const vol = new Map(tickers.map((t) => [t.symbol, Number(t.quoteVolume)]));
const book = new Map(books.map((b) => [b.symbol, b]));
const trading = info.symbols.filter((s) => s.status === 'TRADING' && s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT');

const chosen: { symbol: string; quoteVolume: number; spreadBps: number; spec: SymbolSpec }[] = [];
const rejected: { symbol: string; quoteVolume: number; spreadBps: number | null; reason: string }[] = [];
for (const s of trading) {
  const quoteVolume = vol.get(s.symbol) ?? 0;
  const b = book.get(s.symbol);
  const bid = Number(b?.bidPrice || 0);
  const ask = Number(b?.askPrice || 0);
  const spreadBps = bid > 0 && ask >= bid ? ((ask - bid) / ((ask + bid) / 2)) * 10_000 : null;
  if (quoteVolume < MIN_QUOTE_VOLUME) continue;
  if (spreadBps == null || spreadBps > MAX_SPREAD_BPS) {
    rejected.push({ symbol: s.symbol, quoteVolume, spreadBps, reason: '点差宽于假设的 0.02% 滑点' });
    continue;
  }
  const tick = s.filters.find((f) => f.filterType === 'PRICE_FILTER');
  const lot = s.filters.find((f) => f.filterType === 'LOT_SIZE');
  const minN = s.filters.find((f) => f.filterType === 'MIN_NOTIONAL');
  chosen.push({
    symbol: s.symbol,
    quoteVolume,
    spreadBps,
    spec: {
      symbol: s.symbol,
      base: s.baseAsset,
      group: 'crypto',
      underlyingType: s.underlyingType,
      contractType: 'PERPETUAL',
      pricePrecision: s.pricePrecision,
      quantityPrecision: s.quantityPrecision,
      tickSize: Number(tick?.tickSize || 0.01),
      stepSize: Number(lot?.stepSize || 0.001),
      minQty: Number(lot?.minQty || 0.001),
      minNotional: Number(minN?.notional || 5),
      maxLeverage: 20,
    },
  });
}
chosen.sort((a, b) => b.quoteVolume - a.quoteVolume);
console.log('screen', trading.length, 'trading;', chosen.length, 'pass volume and spread');

const data: Record<string, Candle[]> = {};
const funds: Record<string, FundingPoint[]> = {};
const kept = [];
for (const row of chosen) {
  try {
    const bars = await klines(row.symbol);
    console.log(row.symbol, 'bars', bars.length, 'spread', row.spreadBps.toFixed(2), 'volM', (row.quoteVolume / 1e6).toFixed(1));
    if (bars.length < MIN_BARS) {
      rejected.push({ symbol: row.symbol, quoteVolume: row.quoteVolume, spreadBps: row.spreadBps, reason: `同一窗口只有 ${bars.length} 根 1 分钟 K 线` });
      continue;
    }
    data[row.symbol] = bars;
    funds[row.symbol] = await funding(row.symbol);
    kept.push(row);
  } catch (err) {
    rejected.push({ symbol: row.symbol, quoteVolume: row.quoteVolume, spreadBps: row.spreadBps, reason: err instanceof Error ? err.message : '下载失败' });
  }
}

writeFileSync('/tmp/m1-cache.json', JSON.stringify({ kept, data, funds }));
console.log('cached downloads', Object.keys(data).length);

const base = strategyById('m1_break');
if (!base) throw new Error('missing strategy');
const symbols = kept.map((row) => row.symbol);
const specs = Object.fromEntries(kept.map((row) => [row.symbol, row.spec]));
const grouped = [];
for (const [index, preset] of M1_PRESETS.entries()) {
  const strategy = withParams({ ...base, symbols }, preset);
  const result = runBacktest(strategy, data, {
    fee: M1_FEE,
    slippage: M1_SLIPPAGE,
    funding: funds,
    specs,
    warmup: 40,
  });
  const summary = {
    shipped: index === M1_SHIPPED,
    preset,
    symbols,
    netReturn: result.stats.netReturn,
    maxDrawdown: result.stats.maxDrawdown,
    trades: result.stats.trades,
    winRate: result.stats.winRate,
    finalEquity: result.stats.finalEquity,
    start: result.window.start,
    end: result.window.end,
  };
  grouped.push(summary);
  console.log('GROUP', JSON.stringify(summary));
}

const perSymbol = [];
const shipped = M1_PRESETS[M1_SHIPPED];
for (const symbol of symbols) {
  const strategy = withParams({ ...base, symbols: [symbol] }, shipped);
  const result = runBacktest(strategy, data, {
    fee: M1_FEE,
    slippage: M1_SLIPPAGE,
    funding: funds,
    specs,
    warmup: 40,
    symbols: [symbol],
  });
  const row = kept.find((item) => item.symbol === symbol)!;
  const summary = {
    symbol,
    quoteVolume: row.quoteVolume,
    spreadBps: row.spreadBps,
    fundingPoints: funds[symbol].length,
    netReturn: result.stats.netReturn,
    maxDrawdown: result.stats.maxDrawdown,
    trades: result.stats.trades,
    winRate: result.stats.winRate,
    start: result.window.start,
    end: result.window.end,
  };
  perSymbol.push(summary);
  console.log('SOLO', JSON.stringify(summary));
}

const btcEth = runBacktest(withParams({ ...base, symbols: ['BTCUSDT', 'ETHUSDT'] }, shipped), data, {
  fee: M1_FEE,
  slippage: M1_SLIPPAGE,
  funding: { BTCUSDT: funds.BTCUSDT, ETHUSDT: funds.ETHUSDT },
  specs,
  warmup: 40,
  symbols: ['BTCUSDT', 'ETHUSDT'],
});
console.log('BTC_ETH', JSON.stringify({
  netReturn: btcEth.stats.netReturn,
  maxDrawdown: btcEth.stats.maxDrawdown,
  trades: btcEth.stats.trades,
  winRate: btcEth.stats.winRate,
}));

writeFileSync(new URL('../public/snapshot/klines-1m.json', import.meta.url), JSON.stringify(data));
writeFileSync(new URL('../public/snapshot/m1-specs.json', import.meta.url), JSON.stringify(kept.map((row) => row.spec)));
writeFileSync('/tmp/m1-results.json', JSON.stringify({
  screen: { trading: trading.length, minQuoteVolume: MIN_QUOTE_VOLUME, maxSpreadBps: MAX_SPREAD_BPS, minBars: MIN_BARS, start: START, end: END },
  kept: kept.map((row) => ({ symbol: row.symbol, quoteVolume: row.quoteVolume, spreadBps: row.spreadBps })),
  rejectedWide: rejected.filter((row) => row.quoteVolume >= MIN_QUOTE_VOLUME).sort((a, b) => b.quoteVolume - a.quoteVolume).slice(0, 20),
  grouped,
  perSymbol,
  btcEth: btcEth.stats,
}, null, 2));
console.log('symbols', symbols.join(','));
