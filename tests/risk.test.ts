import { describe, expect, it } from 'vitest';
import { allowedMarketUrl } from '../src/engine/allowlist';
import { evaluateRisk, leverageForSize, orderSize, singleTradeCap } from '../src/engine/risk';
import { createRequire } from 'node:module';
import type { Side } from '../src/engine/types';

const require = createRequire(import.meta.url);
const { allowedMarketUrl: fromMain } = require('../electron/allowlist.cjs') as { allowedMarketUrl: (u: string) => boolean };

const pos = (symbol: string, side: Side, plannedLoss: number, unrealized = 0) => ({ symbol, side, plannedLoss, unrealized });

describe('leverage', () => {
  it('uses only the leverage needed to hold the size, and never above the contract cap', () => {
    expect(leverageForSize(1000, 10000, 50)).toBe(1);
    expect(leverageForSize(25000, 10000, 50)).toBe(3);
    expect(leverageForSize(100000, 1000, 20)).toBe(20);
  });

  it('sizes one trade as half a percent of equity', () => {
    expect(singleTradeCap(10_000)).toBe(50);
  });
});

describe('paper size limits', () => {
  const base = { equity: 10_000, entry: 100, stop: 99, available: 10_000, contractMax: 50, step: 0.001, minQty: 0.001 };

  it('keeps the minimum leverage when cash can hold the risk-sized trade', () => {
    const sized = orderSize(base);
    expect(sized?.leverage).toBe(1);
    expect(sized?.plannedLoss).toBeLessThanOrEqual(50.01);
  });

  it('shrinks the order when one trade would use more margin than the cap', () => {
    const sized = orderSize({ ...base, maxMargin: 100 });
    expect(sized).not.toBeNull();
    expect(sized!.margin).toBeLessThanOrEqual(100.01);
    expect(sized!.qty).toBeLessThan(orderSize(base)!.qty);
  });

  it('uses the bottom of the leverage range when the user asks for more leverage', () => {
    const sized = orderSize({ ...base, leverageMin: 5, leverageMax: 10 });
    expect(sized?.leverage).toBe(5);
  });

  it('does not exceed the top of the leverage range', () => {
    const sized = orderSize({ ...base, available: 100, leverageMin: 1, leverageMax: 3, contractMax: 50 });
    expect(sized).not.toBeNull();
    expect(sized!.leverage).toBeLessThanOrEqual(3);
    expect(sized!.margin).toBeLessThanOrEqual(100.01);
  });
});

describe('evaluateRisk', () => {
  const corr = (a: string, b: string) => {
    const key = [a, b].sort().join('|');
    if (key === 'BTCUSDT|ETHUSDT') return 0.87;
    if (key === 'SAMSUNGUSDT|SKHYNIXUSDT') return 0.94;
    return 0.1;
  };
  const base = { equity: 10_000, pauseNew: false, corr };

  it('rejects a loss above 0.5% and a same-direction correlated pair above 2x', () => {
    expect(evaluateRisk({ ...base, symbol: 'NVDAUSDT', side: 'long', plannedLoss: 51, positions: [] }).ok).toBe(false);
    const hit = evaluateRisk({
      ...base,
      symbol: 'ETHUSDT',
      side: 'long',
      plannedLoss: 50,
      positions: [pos('BTCUSDT', 'long', 51)],
    });
    expect(hit.ok).toBe(false);
    expect(hit.reasons.join()).toMatch(/同向相关/);
    const opposite = evaluateRisk({
      ...base,
      symbol: 'ETHUSDT',
      side: 'short',
      plannedLoss: 40,
      positions: [pos('BTCUSDT', 'long', 40)],
    });
    expect(opposite.ok).toBe(true);
  });

  it('treats Hynix and Samsung as correlated even when the number is missing', () => {
    const unknown = evaluateRisk({
      ...base,
      corr: () => null,
      symbol: 'SAMSUNGUSDT',
      side: 'short',
      plannedLoss: 50,
      positions: [pos('SKHYNIXUSDT', 'short', 51)],
    });
    expect(unknown.ok).toBe(false);
  });

  it('blocks adding to a loser, an immediate reverse, and extreme funding', () => {
    expect(
      evaluateRisk({
        ...base,
        symbol: 'BTCUSDT',
        side: 'long',
        plannedLoss: 20,
        adding: true,
        positions: [pos('BTCUSDT', 'long', 20, -5)],
      }).reasons.join(),
    ).toMatch(/浮亏/);
    expect(
      evaluateRisk({
        ...base,
        symbol: 'BTCUSDT',
        side: 'short',
        plannedLoss: 20,
        immediateReverse: true,
        positions: [],
      }).reasons.join(),
    ).toMatch(/反手/);
    expect(
      evaluateRisk({
        ...base,
        symbol: 'BTCUSDT',
        side: 'short',
        plannedLoss: 20,
        fundingRate: -0.001,
        positions: [],
      }).reasons.join(),
    ).toMatch(/极负/);
    expect(evaluateRisk({ ...base, symbol: 'BTCUSDT', side: 'long', plannedLoss: 20, pauseNew: true, positions: [] }).reasons.join()).toMatch(/暂停/);
  });
});

describe('market url allowlist', () => {
  const samples = [
    'https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=15m',
    'https://www.binance.com/fapi/v1/depth?symbol=NVDAUSDT&limit=20',
    'https://www.binance.com/bapi/futures/v1/friendly/future/common/brackets',
  ];
  const blocked = [
    'https://fapi.binance.com/fapi/v1/order',
    'https://fapi.binance.com/fapi/v1/batchOrders',
    'https://fapi.binance.com/fapi/v1/leverage',
    'https://evil.example/fapi/v1/klines',
    'http://fapi.binance.com/fapi/v1/klines',
  ];
  it('allows public market GET hosts and blocks order paths', () => {
    for (const url of samples) {
      expect(allowedMarketUrl(url)).toBe(true);
      expect(fromMain(url)).toBe(true);
    }
    for (const url of blocked) {
      expect(allowedMarketUrl(url)).toBe(false);
      expect(fromMain(url)).toBe(false);
    }
  });
});
