import { describe, expect, it } from 'vitest';
import { Pulse, PULSE, PULSE_SYMBOLS, executablePulse, topUs, validBook } from '../src/engine/pulse';
import { fallbackSpec } from '../src/engine/format';
import { freshAccount, onQuotes, submitPaper } from '../src/engine/paper';

const symbol = 'NVDAUSDT';
const tick = (now: number, last = 100, bidQty = 100, askQty = 100) =>
  ({ now, last, bid: last - 0.01, ask: last + 0.01, bidQty, askQty });
function seeded() {
  const p = new Pulse();
  for (let i = 1; i <= 40; i++) p.sample(symbol, tick(i * 250), i * 250, 14);
  return p;
}

describe('public book simulation', () => {
  it('ranks current US perpetuals by quote volume with no fixed US names', () => {
    const symbols = Array.from({ length: 12 }, (_, i) => 'ABC' + i + 'USDT');
    const catalog = symbols.map(fallbackSpec);
    const ticker = (symbol: string, quoteVolume: number) => ({ symbol, quoteVolume, last: 1, high: 1, low: 1, changePct: 0 });
    const ticks = symbols.map(ticker);
    expect(topUs(catalog, ticks)).toEqual(symbols.slice(2).reverse());
    expect(topUs(catalog, [ticker(symbols[1], 999), ticker('BTCUSDT', 5000), ...ticks.slice(2)])).toEqual([symbols[1], ...symbols.slice(3).reverse()]);
    expect(PULSE_SYMBOLS).toEqual(['BTCUSDT', 'ETHUSDT', 'SKHYNIXUSDT', 'SAMSUNGUSDT']);
  });
  it('requires valid, fresh quotes and a cost-sized excursion', () => {
    expect(validBook(tick(1), 3749)).toBe(false);
    expect(validBook(tick(10), 9)).toBe(false);
    expect(validBook(tick(1, 100, 0), 1)).toBe(false);
    expect(seeded().sample(symbol, tick(10250, 99.95, 200), 10250, 14)).toBeUndefined();
    expect(seeded().sample(symbol, tick(20000, 99.5, 200), 20000, 14)).toBeUndefined();
  });
  it.each(['long', 'short'])('signals %s only after imbalance flips and checks the next book', side => {
    const b = side === 'long' ? tick(10250, 99.7, 200) : tick(10250, 100.3, 100, 200);
    const d = seeded().sample(symbol, b, b.now, 14)!;
    expect(d.side).toBe(side);
    expect(d.target).toBeCloseTo(100);
    expect(executablePulse(d, tick(10300, b.last), 14)).toBe(true);
    expect(executablePulse(d, tick(10300), 14)).toBe(false);
  });
  it('closes on the first quote at the 30 second time limit', () => {
    const spec = fallbackSpec(symbol);
    const d = seeded().sample(symbol, tick(10250, 99.7, 200), 10250, 14)!;
    const account = submitPaper(freshAccount(0), { ...d, qty: 1, autoQty: false },
      { spec, snap: tick(10300, 99.7), corr: () => null, pauseNew: false, slippage: 0 }).account;
    expect(account.positions[0].strategyId).toBe(PULSE);
    expect(onQuotes(account, { [symbol]: tick(40299, 99.7) }, { [symbol]: spec }).account.positions).toHaveLength(1);
    expect(onQuotes(account, { [symbol]: tick(40300, 99.7) }, { [symbol]: spec }).account.trades[0].exitReason).toBe('盘口策略超时');
  });
});
