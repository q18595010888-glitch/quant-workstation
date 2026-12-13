import { describe, expect, it } from 'vitest';
import { TF_MS } from '../src/engine/format';
import {
  acceptParamChange,
  judgeWindows,
  reviewStrategy,
  sanitizeOverrides,
  type WindowScore,
} from '../src/engine/review';
import { STRATEGIES, type Strategy } from '../src/engine/strategies';
import type { Candle, SymbolSpec } from '../src/engine/types';

const spec: SymbolSpec = {
  symbol: 'TEST',
  base: 'TEST',
  group: 'us',
  underlyingType: 'EQUITY',
  contractType: 'TRADIFI_PERPETUAL',
  pricePrecision: 2,
  quantityPrecision: 2,
  tickSize: 0.01,
  stepSize: 0.01,
  minQty: 0.01,
  minNotional: 1,
  maxLeverage: 20,
};

const ok: WindowScore = { trades: 8, pnl: 40, maxDrawdown: -3 };

function series(n: number, driftAt: (i: number) => number): Candle[] {
  const out: Candle[] = [];
  let px = 100;
  for (let i = 0; i < n; i++) {
    const o = px;
    const c = Math.max(1, px * (1 + driftAt(i)));
    out.push({
      t: i * TF_MS['4h'],
      o,
      h: Math.max(o, c) * 1.002,
      l: Math.min(o, c) * 0.998,
      c,
      v: 1_000,
    });
    px = c;
  }
  return out;
}

function probe(mode: Strategy['defaultMode'], bias: number): Strategy {
  return {
    id: 'probe',
    name: '探针',
    detail: '',
    source: '测试',
    approximation: '测试',
    role: 'strategy',
    symbols: ['TEST'],
    timeframe: '4h',
    defaultMode: mode,
    params: { sideBias: bias },
    neighbors: [],
    tunes: [{ sideBias: bias === 0 ? 1 : 0 }],
    decide(ctx) {
      if (ctx.position) return {};
      if (ctx.candles.length % 6 !== 0) return {};
      const c = ctx.candles[ctx.candles.length - 1];
      const long = (ctx.params.sideBias ?? 0) === 0;
      return {
        entry: {
          side: long ? 'long' : 'short',
          stop: long ? c.c * 0.97 : c.c * 1.008,
          target: long ? c.c * 1.012 : c.c * 0.97,
          reasons: ['测试信号'],
        },
      };
    },
  };
}

const costs = { fee: 0.0005, slippage: 0.0002, specs: { TEST: spec } };

describe('judgeWindows', () => {
  it('keeps a strategy that is stable on both windows', () => {
    const decision = judgeWindows(ok, { trades: 6, pnl: 10, maxDrawdown: -4 });
    expect(decision.action).toBe('keep');
    expect(decision.reason).toMatch(/继续运行/);
  });

  it('pauses when the recent window has too few trades', () => {
    const decision = judgeWindows({ trades: 2, pnl: 30, maxDrawdown: -1 }, ok);
    expect(decision.action).toBe('pause');
    expect(decision.reason).toMatch(/少于 5 笔/);
    expect(decision.reason).toMatch(/历史保留/);
  });

  it('keeps the current rule when the recent window is sound even if the held-out sample is small', () => {
    expect(judgeWindows(ok, { trades: 1, pnl: -5, maxDrawdown: -1 }).action).toBe('keep');
  });

  it('pauses on excessive recent drawdown', () => {
    const decision = judgeWindows({ trades: 8, pnl: 10, maxDrawdown: -12 }, ok);
    expect(decision.action).toBe('pause');
    expect(decision.reason).toMatch(/回撤/);
  });

  it('pauses when the recent window loses after costs', () => {
    const decision = judgeWindows(
      { trades: 8, pnl: -20, maxDrawdown: -4 },
      { trades: 8, pnl: 15, maxDrawdown: -3 },
    );
    expect(decision.action).toBe('pause');
    expect(decision.reason).toMatch(/扣费后为负/);
  });

  it('keeps a profitable recent window and leaves the held-out loss for the parameter check', () => {
    const decision = judgeWindows(ok, { trades: 8, pnl: -12, maxDrawdown: -5 });
    expect(decision.action).toBe('keep');
  });
});

describe('acceptParamChange', () => {
  it('accepts a neighbor that is better recently and not worse on the held-out window', () => {
    expect(acceptParamChange({
      recent: ok,
      held: ok,
      altRecent: { trades: 8, pnl: 80, maxDrawdown: -2 },
      altHeld: { trades: 8, pnl: 40, maxDrawdown: -3 },
    })).toBe(true);
  });

  it('rejects a neighbor that only wins on the latest window', () => {
    expect(acceptParamChange({
      recent: ok,
      held: ok,
      altRecent: { trades: 8, pnl: 90, maxDrawdown: -2 },
      altHeld: { trades: 8, pnl: 10, maxDrawdown: -8 },
    })).toBe(false);
  });

  it('rejects a change when a window has too few trades', () => {
    expect(acceptParamChange({
      recent: { trades: 2, pnl: 1, maxDrawdown: -1 },
      held: ok,
      altRecent: ok,
      altHeld: ok,
    })).toBe(false);
  });
});

describe('reviewStrategy', () => {
  it('waits and does not invent numbers when history is too short', () => {
    const range = STRATEGIES.find((s) => s.id === 'range_va');
    expect(range).toBeTruthy();
    const decision = reviewStrategy(range!, { BTCUSDT: series(10, () => 0.001) }, costs);
    expect(decision.action).toBe('wait');
    expect(decision.recent).toBeNull();
    expect(decision.held).toBeNull();
    expect(decision.param).toBeNull();
    expect(decision.reason).toMatch(/等数据/);
    expect(decision.reason).not.toMatch(/U/);
  });

  it('leaves the funding filter running without a parameter change', () => {
    const filter = STRATEGIES.find((s) => s.id === 'funding_filter');
    const decision = reviewStrategy(filter!, {}, costs);
    expect(decision.action).toBe('keep');
    expect(decision.param).toBeNull();
    expect(decision.recent).toBeNull();
  });

  it('does not promote an observation strategy when the backtest is profitable', () => {
    const decision = reviewStrategy(probe('observe', 0), { TEST: series(220, () => 0.004) }, costs);
    expect(decision.action).toBe('observe');
    expect(decision.param).toBeNull();
    expect(decision.params.sideBias).toBe(0);
    expect(decision.recent?.pnl).toBeGreaterThan(0);
    expect(decision.reason).toMatch(/不会因为一次回测/);
  });

  it('replaces a parameter only when the held-out window does not get worse', () => {
    const decision = reviewStrategy(probe('running', 1), { TEST: series(220, () => 0.004) }, costs);
    expect(decision.action).toBe('change');
    expect(decision.param).toEqual({ key: 'sideBias', from: 1, to: 0 });
    expect(decision.recent?.pnl).toBeGreaterThan(0);
    expect(decision.held?.pnl).toBeGreaterThan(0);
    expect(decision.reason).toMatch(/对照段没有变差/);
  });

  it('does not retune to the latest profitable side when the earlier window is worse', () => {
    const candles = series(220, (i) => (i < 120 ? -0.004 : 0.004));
    const decision = reviewStrategy(probe('running', 0), { TEST: candles }, costs);
    expect(decision.param).toBeNull();
    expect(decision.action).toBe('keep');
    expect(decision.recent?.pnl).toBeGreaterThan(0);
    expect(decision.held?.pnl).toBeLessThan(0);
  });
});

describe('sanitizeOverrides', () => {
  it('keeps only predefined parameter values', () => {
    const clean = sanitizeOverrides({
      range_va: { lookback: 36 },
      two_b: { swing: 99 },
      missing: { lookback: 48 },
    });
    expect(clean.range_va).toEqual({ lookback: 36 });
    expect(clean.two_b).toBeUndefined();
    expect(clean.missing).toBeUndefined();
  });
});
