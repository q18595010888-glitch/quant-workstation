import { describe, expect, it } from 'vitest';
import { runBacktest } from '../src/engine/backtest';
import { TF_MS } from '../src/engine/format';
import { skipUiBacktest } from '../src/engine/review';
import { M1_FEE, M1_PRESETS, M1_SHIPPED, M1_SLIPPAGE, strategyById, withParams } from '../src/engine/strategies';
import type { Candle, SymbolSpec } from '../src/engine/types';

const spec: SymbolSpec = {
  symbol: 'TEST',
  base: 'TEST',
  group: 'crypto',
  underlyingType: 'COIN',
  contractType: 'PERPETUAL',
  pricePrecision: 2,
  quantityPrecision: 3,
  tickSize: 0.1,
  stepSize: 0.001,
  minQty: 0.001,
  minNotional: 5,
  maxLeverage: 20,
};

function flatThenBreak(): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < 16; i++) {
    const px = i === 15 ? 102 : 100;
    out.push({ t: i * TF_MS['1m'], o: 100, h: px, l: 99.5, c: px, v: 10 });
  }
  out.push({ t: 16 * TF_MS['1m'], o: 102, h: 102.4, l: 101.6, c: 102.2, v: 10 });
  return out;
}

describe('1-minute breakout', () => {
  it('does not recompute the long 1-minute sample on the interface thread', () => {
    const strategy = strategyById('m1_break');
    expect(skipUiBacktest(strategy, 12 * 20_160)).toBe(true);
    expect(strategy?.defaultMode).toBe('observe');
    expect(skipUiBacktest(strategyById('s1_flow'), 100)).toBe(true);
    expect(skipUiBacktest(strategyById('range_va'), 500)).toBe(false);
  });

  it('ships the middle preset and stays in observation', () => {
    const strategy = strategyById('m1_break');
    expect(strategy?.defaultMode).toBe('observe');
    expect(strategy?.timeframe).toBe('1m');
    expect(strategy?.symbols).toContain('BTCUSDT');
    expect(strategy?.symbols).toContain('ETHUSDT');
    expect(strategy?.symbols).toContain('SOLUSDT');
    expect(strategy?.symbols).not.toContain('NVDAUSDT');
    expect(strategy?.symbols.length).toBeGreaterThan(2);
    expect(strategy?.params).toEqual(M1_PRESETS[M1_SHIPPED]);
    expect(M1_PRESETS).toHaveLength(3);
    expect(M1_SHIPPED).toBe(1);
  });

  it('signals a long only after the close breaks the prior high', () => {
    const strategy = strategyById('m1_break');
    expect(strategy).toBeTruthy();
    const candles = flatThenBreak();
    const before = strategy!.decide({
      symbol: 'TEST',
      candles: candles.slice(0, 15),
      all: {},
      params: strategy!.params,
    });
    expect(before.entry).toBeUndefined();
    const signal = strategy!.decide({
      symbol: 'TEST',
      candles: candles.slice(0, 16),
      all: {},
      params: strategy!.params,
    });
    expect(signal.entry?.side).toBe('long');
    expect(signal.entry?.reasons[0]).toMatch(/突破/);
  });

  it('fills the next open and keeps the stop when both sides are touched', () => {
    const strategy = withParams(strategyById('m1_break')!, { bars: 2, stopBps: 100, targetBps: 100 });
    const candles: Candle[] = [
      { t: 0, o: 100, h: 100, l: 99, c: 100, v: 1 },
      { t: TF_MS['1m'], o: 100, h: 100, l: 99, c: 100, v: 1 },
      { t: 2 * TF_MS['1m'], o: 100, h: 100, l: 99, c: 100, v: 1 },
      { t: 3 * TF_MS['1m'], o: 100, h: 101, l: 100, c: 101, v: 1 },
      { t: 4 * TF_MS['1m'], o: 101, h: 103, l: 99, c: 100, v: 1 },
    ];
    const result = runBacktest({ ...strategy, symbols: ['TEST'] }, { TEST: candles }, {
      warmup: 2,
      fee: M1_FEE,
      slippage: M1_SLIPPAGE,
      specs: { TEST: spec },
      flatten: true,
    });
    expect(result.trades.length).toBeGreaterThan(0);
    expect(result.trades[0].exitReason).toBe('止损');
    expect(result.trades[0].fee).toBeGreaterThan(0);
  });
});
