import { describe, expect, it } from 'vitest';
import { Trial, Flow, basis, parseQuote, parseTrade, type Quote } from '../src/research/core';
import { fallbackSpec } from '../src/engine/format';
import { PULSE } from '../src/engine/pulse';
import type { DraftOrder } from '../src/engine/types';

const symbol = 'BTCUSDT';
const base: Quote = { venue: 0, bid: 99, ask: 100, bidQty: 10, askQty: 10, symbol, received: 1100, event: 1000 };
const order: DraftOrder = {
  symbol,
  side: 'long',
  type: 'market',
  price: null,
  trigger: null,
  qty: 1,
  stop: 98,
  target: 105,
  strategyId: PULSE,
  signalAt: 1100,
  autoQty: false,
  fok: false,
};
const cfg = { pauseNew: false, takerFeeBps: 5, slippageBps: 2, maxMargin: 500, leverageMin: 1, leverageMax: 10 };
const snap = { last: 99.95, bid: 99.9, ask: 100, bidQty: 10, askQty: 10, now: 1000 };
const trade = { e: 'aggTrade', s: symbol, p: '100', q: '1', m: false, T: 1000, a: 11 };
describe('independent public research', () => {
  it('normalizes all five sources', () => {
    const b = [['99', '10']],
      a = [['100', '10']];
    const fixtures = [
      { data: { e: 'depthUpdate', s: symbol, E: 1000, b, a } },
      { stream: 'btcusdt@depth5', data: { bids: b, asks: a } },
      { arg: { instId: 'BTC-USDT' }, data: [{ ts: 1000, bids: b, asks: a }] },
      { ts: 1000, data: { s: symbol, b, a } },
      {
        type: 'ticker',
        product_id: 'BTC-USD',
        time: new Date(1000).toISOString(),
        best_bid: 99,
        best_ask: 100,
        best_bid_size: 10,
        best_ask_size: 10,
      },
    ];
    fixtures.forEach((v, i) =>
      expect(parseQuote(i, v, 1100)).toEqual({ ...base, venue: i, event: i === 1 ? 0 : 1000 }),
    );
  });
  it('excludes stale, skewed, mixed fiat, and symbol mismatches', () => {
    expect(basis(base, { ...base, bid: 101, ask: 102, venue: 2 }, 1200)?.buy).toBeCloseTo(100);
    expect(basis(base, { ...base, venue: 4 }, 1200)).toBeNull();
    expect(basis(base, { ...base, event: 2100 }, 2200)).toBeNull();
    expect(basis(base, { ...base, symbol: 'ETHUSDT' }, 1200)).toBeNull();
    expect(basis(base, base, 4000)).toBeNull();
  });
  it('deduplicates aggregate trades and ages the rolling window', () => {
    const f = new Flow();
    f.add(parseTrade(trade, 1100)!);
    f.add(parseTrade(trade, 1100)!);
    expect(f.stats(1200)).toMatchObject({ buy: 100, sell: 0, cvd: 1, count: 1 });
    f.add(parseTrade({ ...trade, a: 12, m: true, q: 2 }, 1200)!);
    expect(f.stats(1300)).toMatchObject({ sell: 200, cvd: -1, count: 2 });
    expect(f.stats(62000)).toMatchObject({ count: 0, cvd: -1 });
    f.add(parseTrade({ ...trade, a: 15, T: 63000 }, 64000)!);
    expect(f.gaps).toBe(1);
  });
  it('ignores future and not yet received flow in the confirmation window', () => {
    const f = new Flow();
    f.add(parseTrade({ ...trade, T: 1300 }, 1100)!);
    f.add(parseTrade({ ...trade, a: 12 }, 1400)!);
    expect(f.stats(1200)).toMatchObject({ count: 0, buy: 0, sell: 0 });
  });
  it('uses isolated accounts, flow confirmation and only a later quote', () => {
    const a = new Trial(false),
      b = new Trial(true),
      f = new Flow();
    for (const t of [a, b]) {
      t.switch(true);
      t.step(fallbackSpec(symbol), snap, 1100, order, f, cfg, new Map(), true);
      expect(t.account.positions.length).toBe(0);
      t.step(fallbackSpec(symbol), { ...snap, now: 1200 }, 1300, undefined, f, cfg, new Map(), true);
    }
    expect(a.account.positions).toHaveLength(1);
    expect(b.account.positions).toHaveLength(0);
    expect(b.account.wallet).toBe(10000);
    f.add(parseTrade(trade, 1100)!);
    b.step(fallbackSpec(symbol), snap, 1100, order, f, cfg, new Map(), true);
    expect(b.pending.size).toBe(1);
    b.step(
      fallbackSpec(symbol),
      { ...snap, now: 1200 },
      1300,
      undefined,
      f,
      { ...cfg, pauseNew: true },
      new Map(),
      true,
    );
    expect(b.account.wallet).toBe(10000);
    expect(b.pending.size).toBe(0);
  });
});
