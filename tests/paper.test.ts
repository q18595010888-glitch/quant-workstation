import { describe, expect, it } from 'vitest';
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
