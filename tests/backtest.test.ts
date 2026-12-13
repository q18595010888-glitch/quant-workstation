import { describe, expect, it } from 'vitest';
import { intrabarExit, runBacktest } from '../src/engine/backtest';
import { TF_MS } from '../src/engine/format';
import type { Candle, SymbolSpec } from '../src/engine/types';
import type { Strategy } from '../src/engine/strategies';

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

function candle(i: number, o: number, h: number, l: number, c: number): Candle {
  return { t: i * TF_MS['4h'], o, h, l, c, v: 10 };
}

describe('intrabar', () => {
  it('prices gap stops at the opening quote', () => {
    expect(intrabarExit(candle(0, 80, 85, 75, 82), 'long', 90, 120)?.price).toBe(80);
    expect(intrabarExit(candle(0, 125, 130, 115, 120), 'short', 110, 90)?.price).toBe(125);
  });
  it('counts the stop when stop and target are both touched', () => {
    const bar = candle(0, 100, 130, 80, 100);
    expect(intrabarExit(bar, 'long', 90, 120)?.reason).toBe('止损');
    expect(intrabarExit(bar, 'short', 110, 85)?.reason).toBe('止损');
    expect(intrabarExit(bar, 'long', 70, 120)?.reason).toBe('止盈');
  });
});

describe('backtest fill', () => {
  it('confirms on the close and fills the next open', () => {
    const candles = [
      candle(0, 100, 101, 99, 100),
      candle(1, 100, 102, 99, 110),
      candle(2, 103, 104, 102, 103),
      candle(3, 103, 104, 102, 103),
      candle(4, 103, 140, 70, 100),
    ];
    const strategy: Strategy = {
      id: 'unit',
      name: 'unit',
      detail: '',
      source: '测试',
      approximation: '测试',
      role: 'strategy',
      symbols: ['TEST'],
      timeframe: '4h',
      defaultMode: 'observe',
      params: {},
      neighbors: [],
      decide(ctx) {
        const c = ctx.candles[ctx.candles.length - 1];
        if (!ctx.position && c.t === TF_MS['4h']) {
          return { entry: { side: 'long', stop: 90, target: 120, reasons: ['测试信号'] } };
        }
        return {};
      },
    };
    const result = runBacktest(strategy, { TEST: candles }, {
      warmup: 0,
      fee: 0,
      slippage: 0,
      specs: { TEST: spec },
    });
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].entry).toBe(103);
    expect(result.trades[0].exitReason).toBe('止损');
    expect(result.trades[0].exit).toBe(90);
    expect(result.signals[0].t).toBe(2 * TF_MS['4h']);
    const pnl = result.trades.reduce((s, t) => s + t.pnl, 0);
    expect(Math.abs(pnl - (result.stats.finalEquity - 10_000))).toBeLessThan(0.05);
  });

  it('does not let the strategy see the next candle', () => {
    const candles = [candle(0, 100, 101, 99, 100), candle(1, 100, 101, 99, 100), candle(2, 100, 101, 99, 100)];
    const strategy: Strategy = {
      id: 'peek',
      name: 'peek',
      detail: '',
      source: '测试',
      approximation: '测试',
      role: 'strategy',
      symbols: ['TEST'],
      timeframe: '4h',
      defaultMode: 'observe',
      params: {},
      neighbors: [],
      decide(ctx) {
        const last = ctx.candles[ctx.candles.length - 1].t;
        if (ctx.candles.some((c) => c.t > last)) throw new Error('future candle');
        return {};
      },
    };
    expect(() => runBacktest(strategy, { TEST: candles }, { warmup: 0, flatten: false })).not.toThrow();
  });
});
