import type { MarketSnap } from './paper';
import type { DraftOrder, SymbolSpec, Ticker } from './types';

export const PULSE = 'book_revert';
export const PULSE_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SKHYNIXUSDT', 'SAMSUNGUSDT'];
export function topUs(catalog: SymbolSpec[], tickers: Ticker[]) {
  const us = new Set(catalog.filter(s => s.group === 'us' && s.underlyingType === 'EQUITY' &&
    s.contractType === 'TRADIFI_PERPETUAL' && s.symbol.endsWith('USDT')).map(s => s.symbol));
  const volume = new Map(tickers.filter(t => us.has(t.symbol) && t.quoteVolume > 0 && Number.isFinite(t.quoteVolume))
    .map(t => [t.symbol, t.quoteVolume]));
  return [...volume.keys()].sort((a, b) => volume.get(b)! - volume.get(a)! || a.localeCompare(b)).slice(0, 10);
}

export const HOLD_MS = 30_000;
export const manualRun = (id: string) => id === PULSE || id === 'm1_break';

export function validBook(b: MarketSnap, now: number) {
  return b.bid != null && b.ask != null && b.ask > b.bid && b.bid > 0 &&
    b.bidQty > 0 && b.askQty > 0 && [b.bid, b.ask, b.bidQty, b.askQty, b.now].every(Number.isFinite) &&
    b.now <= now && now - b.now < 3000;
}

// Quote-time sampling. The reference excludes the sample being evaluated.
export class Pulse {
  private rows: { t: number; mid: number; imbalance: number }[] = [];
  private next = 0;
  last = 0;
  status = '等待盘口';
  signals = 0;
  sample(symbol: string, b: MarketSnap, now: number, costBps: number): DraftOrder | undefined {
    if (!validBook(b, now) || b.now <= this.last) return;
    if (b.now - this.last > 3000) this.rows = [];
    this.last = b.now;
    const prev = this.rows.at(-1);
    if (prev && b.now - prev.t < 250) return;
    const mid = (b.bid! + b.ask!) / 2;
    const imbalance = (b.bidQty - b.askQty) / (b.bidQty + b.askQty);
    while (this.rows.length && this.rows[0].t < b.now - 30_000) this.rows.shift();
    const n = this.rows.length;
    const mean = n ? this.rows.reduce((v, r) => v + r.mid, 0) / n : mid;
    this.rows.push({ t: b.now, mid, imbalance });
    if (!prev || n < 20 || b.now - this.rows[0].t < 10_000) {
      this.status = '采样中 · ' + (n + 1);
      return;
    }
    const spread = (b.ask! - b.bid!) / mid * 10000;
    const distance = Math.abs(mid - mean);
    const edge = distance / mid * 10000;
    const hurdle = costBps + spread;
    if (!(edge > hurdle && Number.isFinite(hurdle) && hurdle >= 0)) {
      this.status = '偏离 ' + edge.toFixed(1) + ' / 门槛 ' + hurdle.toFixed(1) + ' bp';
      return;
    }
    if (now < this.next) { this.status = '冷却中'; return; }
    const buy = mid < mean;
    if (!(buy ? prev.imbalance < 0.2 && imbalance >= 0.2 : prev.imbalance > -0.2 && imbalance <= -0.2)) {
      this.status = '等待盘口反转';
      return;
    }
    this.next = now + 3000;
    this.signals++;
    this.status = buy ? '多向信号' : '空向信号';
    return { symbol, side: buy ? 'long' : 'short', type: 'market', price: null, trigger: null,
      qty: 0, autoQty: true, fok: false, strategyId: PULSE, signalAt: now,
      stop: buy ? mid - distance : mid + distance, target: mean,
      reasons: ['盘口反转 · 偏离 ' + edge.toFixed(1) + ' bp，成本门槛 ' + hurdle.toFixed(1) + ' bp'] };
  }
}

export function executablePulse(draft: DraftOrder, b: MarketSnap, costBps: number) {
  if (!b.bid || !b.ask) return false;
  const buy = draft.side === 'long';
  const price = buy ? b.ask : b.bid;
  const remaining = buy ? draft.target - price : price - draft.target;
  return remaining > price * costBps / 10000 + (b.ask - b.bid) / 2;
}
