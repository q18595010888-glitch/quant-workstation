import { describe, expect, it } from 'vitest';
import { accrueFunding, reducePosition, flattenAll } from '../src/engine/paper';
import { fallbackSpec } from '../src/engine/format';
import { closePosition, freshAccount, quoteOrder, submitPaper, withPaperCapital, type PaperEnv } from '../src/engine/paper';
import { allowedMarketUrl } from '../src/engine/allowlist';
import { LIVE_TRADING } from '../src/engine/live';
import type { DraftOrder } from '../src/engine/types';

function env(over: Partial<PaperEnv> = {}): PaperEnv {
  return {
    spec: fallbackSpec('NVDAUSDT'),
    snap: { last: 128.29, bid: 128.28, ask: 128.3, bidQty: 100, askQty: 100, now: 1_000 },
    pauseNew: false,
    corr: () => 0.1,
    slippage: 0,
    equity: 10_000,
    ...over,
  };
}

function draft(over: Partial<DraftOrder> = {}): DraftOrder {
  return {
    symbol: 'NVDAUSDT',
    side: 'long',
    type: 'market',
    price: null,
    trigger: null,
    qty: 0,
    stop: 126.92,
    target: 132,
    fok: false,
    strategyId: null,
    autoQty: true,
    ...over,
  };
}

describe('paper orders', () => {
  it.each(['long', 'short'] as const)('reconciles %s funding, reducing and flattening', (side) => {
    const initial = freshAccount(1_000);
    const settings = env({ slippage: 0.0002, takerFee: 0.0007 });
    const order = draft(side === 'long' ? {} : { side, stop: 130, target: 120 });
    const opened = submitPaper(initial, order, settings).account;
    const position = opened.positions[0];
    const events = [{ symbol: position.symbol, t: 2_000, rate: 0.001, markPrice: 130 }];
    const funded = accrueFunding(opened, events, () => 90);
    const expected = position.qty * 0.13 * (side === 'long' ? -1 : 1);
    expect(funded.wallet - opened.wallet).toBeCloseTo(expected, 8);
    expect(accrueFunding(funded, events, () => 90)).toEqual(funded);
    const reduced = reducePosition(funded, position.symbol, env({
      ...settings, snap: { ...settings.snap, now: 3_000 },
    })).account;
    const part = reduced.trades[0];
    expect(part.funding).toBeCloseTo(expected * part.qty / position.qty, 8);
    expect(part.slippage).toBeGreaterThan(position.slippage * part.qty / position.qty);
    const done = flattenAll(reduced, () => 129, 4_000, settings.slippage, 'test', settings.takerFee).account;
    expect(done.trades).toHaveLength(2);
    expect(done.trades.reduce((v, t) => v + t.funding, 0)).toBeCloseTo(expected, 8);
    expect(done.trades.reduce((v, t) => v + t.fee - t.exit * t.qty * 0.0007, 0)).toBeCloseTo(position.entryFee, 8);
    expect(done.trades.reduce((v, t) => v + t.pnl, 0)).toBeCloseTo(done.wallet - initial.wallet, 8);
  });

  it('rejects unknown routes and non-market query parameters', () => {
    const base = 'https://fapi.binance.com/fapi/v1/';
    expect(allowedMarketUrl(base + 'unknown')).toBe(false);
    expect(allowedMarketUrl(base + 'depth?signature=sample')).toBe(false);
    expect(allowedMarketUrl(base + 'fundingRate?symbol=BTCUSDT&startTime=1&endTime=2&limit=1000')).toBe(true);
  });

  it('opens from stop distance at 1x when cash can hold the size, and rejects an immediate opposite', () => {
    const first = submitPaper(freshAccount(1_000), draft(), env());
    expect(first.ok).toBe(true);
    expect(first.account.positions).toHaveLength(1);
    expect(first.account.positions[0].leverage).toBe(1);
    expect(first.account.positions[0].plannedLoss).toBeLessThanOrEqual(50.01);
    const opposite = submitPaper(first.account, draft({ side: 'short', stop: 130, target: 120 }), env());
    expect(opposite.ok).toBe(false);
    expect(opposite.logs.some((l) => l.tag === 'RISK')).toBe(true);
  });

  it('rejects a quantity whose planned loss exceeds 0.5% of equity', () => {
    const quoted = quoteOrder(freshAccount(1_000), draft({ autoQty: false, qty: 100, stop: 120, target: 140 }), env());
    expect(quoted.decision.ok).toBe(false);
    expect(quoted.decision.reasons.join()).toMatch(/0\.5%/);
  });

  it('keeps strategy, signal basis, fee and times on the closed trade', () => {
    const opened = submitPaper(freshAccount(1_000), draft({
      strategyId: 'range_va',
      reasons: ['区间下沿看涨吞没'],
      signalAt: 500,
    }), env());
    expect(opened.ok).toBe(true);
    expect(opened.account.positions[0].reasons).toEqual(['区间下沿看涨吞没']);
    expect(opened.account.positions[0].signalAt).toBe(500);
    expect(opened.account.positions[0].strategyId).toBe('range_va');
    const closed = closePosition(opened.account, 'NVDAUSDT', env(), '止损');
    const trade = closed.account.trades[0];
    expect(trade.strategyId).toBe('range_va');
    expect(trade.symbol).toBe('NVDAUSDT');
    expect(trade.reasons).toEqual(['区间下沿看涨吞没']);
    expect(trade.signalAt).toBe(500);
    expect(trade.openedAt).toBe(1_000);
    expect(trade.closedAt).toBe(1_000);
    expect(trade.fee).toBeGreaterThan(0);
    expect(trade.funding).toBe(0);
    expect(Number.isFinite(trade.pnl)).toBe(true);
    expect(trade.exitReason).toBe('止损');
  });

  it('changes paper cash without dropping positions or trades', () => {
    const opened = submitPaper(freshAccount(1_000), draft(), env());
    const trades = [{
      id: 'kept',
      source: 'paper' as const,
      strategyId: 'range_va',
      symbol: 'NVDAUSDT',
      side: 'long' as const,
      qty: 1,
      entry: 1,
      exit: 1,
      stop: 1,
      target: 1,
      signalAt: 1,
      openedAt: 1,
      closedAt: 1,
      fee: 1,
      funding: 0,
      slippage: 0,
      pnl: 1,
      plannedLoss: 1,
      exitReason: '止盈',
      reasons: ['保留'],
      example: false,
    }];
    const marked = { ...opened.account, trades };
    const next = withPaperCapital(marked, 25_000);
    expect(next.wallet).toBe(25_000);
    expect(next.positions).toBe(marked.positions);
    expect(next.positions.length).toBeGreaterThan(0);
    expect(next.trades).toBe(trades);
    expect(next.orders).toBe(marked.orders);
  });

  it('keeps live and testnet orders disabled and does not ask for API keys', () => {
    expect(LIVE_TRADING.realOrders).toBe(false);
    expect(LIVE_TRADING.testnetOrders).toBe(false);
    expect(LIVE_TRADING.asksForApiKeys).toBe(false);
    expect(allowedMarketUrl('https://fapi.binance.com/fapi/v1/order')).toBe(false);
    expect(allowedMarketUrl('https://demo-fapi.binance.com/fapi/v1/order')).toBe(false);
  });

  it('does not keep secrets inside the account object', () => {
    const text = JSON.stringify(freshAccount());
    expect(text.includes('apiKey')).toBe(false);
    expect(text.includes('secret')).toBe(false);
  });
});
