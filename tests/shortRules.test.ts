import { describe, expect, it } from 'vitest';
import { SHORT_RULES } from '../src/engine/shortRules';
import { strategyById } from '../src/engine/strategies';
import type { Candle } from '../src/engine/types';

function rising(n: number, volume = 10, tb = 6): Candle[] {
  const out: Candle[] = [];
  let px = 100;
  for (let i = 0; i < n; i++) {
    const o = px;
    const c = px * 1.0002;
    out.push({ t: i * 60_000, o, h: c, l: o, c, v: volume, tb });
    px = c;
  }
  return out;
}

function withLast(candles: Candle[], patch: Partial<Candle>): Candle[] {
  const next = candles.slice();
  next[next.length - 1] = { ...next[next.length - 1], ...patch };
  return next;
}

describe('abandoned short rules', () => {
  it('keeps S1 S2 and S3 in observation and refuses paper entries', () => {
    for (const id of ['s1_flow', 's2_flow', 's3_flow']) {
      const strategy = strategyById(id);
      expect(strategy?.defaultMode).toBe('observe');
      expect(strategy?.abandoned).toBe(true);
      expect(strategy?.symbols).toEqual(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
      expect(strategy?.tunes ?? []).toEqual([]);
    }
    expect(SHORT_RULES.map((rule) => rule.name)).toEqual([
      '1小时方向+放量突破',
      '1小时方向+主动买卖失衡',
      '结构+放量+主动资金共振',
    ]);
  });

  it('lets S1 go long only when the 1h bias, breakout, volume and taker ratio all pass', () => {
    const strategy = strategyById('s1_flow')!;
    const quiet = rising(1800);
    expect(strategy.decide({ symbol: 'BTCUSDT', candles: quiet, all: {}, params: {} }).entry).toBeUndefined();
    const burst = withLast(quiet, { v: 100, tb: 60 });
    const signal = strategy.decide({ symbol: 'BTCUSDT', candles: burst, all: {}, params: {} });
    expect(signal.entry?.side).toBe('long');
    expect(signal.entry?.stopFrac).toBe(0.0025);
    expect(signal.entry?.targetFrac).toBe(0.004);
    const weak = withLast(quiet, { v: 100, tb: 50 });
    expect(strategy.decide({ symbol: 'BTCUSDT', candles: weak, all: {}, params: {} }).entry).toBeUndefined();
    const missing = burst.map((bar, index) => (index === burst.length - 1 ? { ...bar, tb: undefined } : bar));
    expect(strategy.decide({ symbol: 'BTCUSDT', candles: missing, all: {}, params: {} }).entry).toBeUndefined();
  });

  it('stops new entries after the frozen hourly cap and exits on the time stop', () => {
    const s1 = strategyById('s1_flow')!;
    const burst = withLast(rising(1800), { v: 100, tb: 60 });
    const now = burst[burst.length - 1].t;
    const capped = s1.decide({
      symbol: 'BTCUSDT',
      candles: burst,
      all: {},
      params: {},
      recentEntries: [now - 50 * 60_000, now - 40 * 60_000, now - 10 * 60_000],
    });
    expect(capped.entry).toBeUndefined();
    const s3 = strategyById('s3_flow')!;
    const two = s3.decide({
      symbol: 'BTCUSDT',
      candles: burst,
      all: {},
      params: {},
      recentEntries: [now - 20 * 60_000, now - 10 * 60_000],
    });
    expect(two.entry).toBeUndefined();
    const timed = s1.decide({
      symbol: 'BTCUSDT',
      candles: burst,
      all: {},
      params: {},
      position: { side: 'long', entry: 100, openedAt: now - 50 * 60_000, barsHeld: 45 },
    });
    expect(timed.exit?.reason).toBe('时间止损');
  });

  it('requires the taker burst and the upper third for S2', () => {
    const strategy = strategyById('s2_flow')!;
    const base = rising(1800);
    const last = base[base.length - 1];
    const placed = withLast(base, { o: last.o, l: last.c * 0.99, h: last.c, c: last.c, v: 40, tb: 30 });
    expect(strategy.decide({ symbol: 'ETHUSDT', candles: placed, all: {}, params: {} }).entry?.side).toBe('long');
    expect(strategy.decide({ symbol: 'ETHUSDT', candles: placed, all: {}, params: {} }).entry?.stopFrac).toBe(0.003);
    const mid = withLast(base, { o: last.o, l: last.c * 0.99, h: last.c * 1.01, c: last.c, v: 40, tb: 30 });
    expect(strategy.decide({ symbol: 'ETHUSDT', candles: mid, all: {}, params: {} }).entry).toBeUndefined();
  });
});
