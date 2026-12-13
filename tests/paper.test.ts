import { describe, expect, it } from 'vitest';
import { accrueFunding, reducePosition, flattenAll, ledgerStats, snapFrom, onQuotes } from '../src/engine/paper';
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


describe('hedged cross simulation', () => {
  const symbol = 'NVDAUSDT';
  const at = (now: number, price = 128.3) => env({ hedgeMode: true,
    snap: { ...env().snap, now, last: price, ask: price, bid: price } });
  const order = draft({ autoQty: false, qty: 4 });
  const start = () => submitPaper(freshAccount(0), order, at(1000)).account;

  it('requires an unambiguous close and preserves the other leg', () => {
    const both = submitPaper(start(), { ...order, side: 'short', stop: 130, target: 125 }, at(2000)).account;
    expect(both.positions).toHaveLength(2);
    expect(closePosition(both, symbol, at(3000)).ok).toBe(false);
    const [long, short] = both.positions;
    const closed = closePosition(both, symbol, { ...at(3000), positionId: short.id });
    expect(closed.account.positions).toEqual([long]);
    expect(closed.account.trades[0].side).toBe('short');
  });

  it('reserves shared margin and rejects a different owner', () => {
    expect(submitPaper(start(), order, { ...at(2000), equity: 100 }).ok).toBe(false);
    expect(submitPaper(start(), { ...order, strategyId: 'other' }, at(2000)).ok).toBe(false);
  });

  it('replays late funding across additions, reductions and final close', () => {
    const added = submitPaper(start(), { ...order, qty: 2 }, at(3000, 128.5)).account;
    expect(added.positions[0].qty).toBe(6);
    const trimmed = reducePosition(added, symbol, at(5000)).account;
    const closed = closePosition(trimmed, symbol, at(7000)).account;
    const rows = [6000, 4000, 2000, 8000, 4000].map(t => ({ symbol, t, rate: 0.001, markPrice: 100 }));
    const done = accrueFunding(closed, rows, () => 0);
    expect(done.wallet - closed.wallet).toBeCloseTo(-1.3);
    expect(done.trades[1].funding).toBeCloseTo(-0.5);
    expect(done.trades[0].funding).toBeCloseTo(-0.8);
    expect(accrueFunding(done, rows, () => 0)).toEqual(done);
    const stats = ledgerStats(done.trades).get('manual')!;
    expect(stats.net).toBeCloseTo(done.wallet - freshAccount(0).wallet);
    expect(stats.drawdown).toBeCloseTo(-stats.net);
  });

  it('walks visible levels, cancels remainder and enforces FOK limit', () => {
    const snap = snapFrom(128.29, { ts: 1000, bids: [], asks: [{ price: 128.3, qty: 1 }, { price: 128.6, qty: 2 }] }, 1000);
    const effect = submitPaper(freshAccount(0), order, env({ snap }));
    expect(effect.account.orders[0]).toMatchObject({ qty: 4, filledQty: 3, fillPrice: 128.5, status: 'partial' });
    for (const price of [128, 128.3]) {
      const fok = submitPaper(freshAccount(0), { ...order, qty: 2, price, type: 'limit', fok: true }, env({ snap }));
      expect(fok.account.orders[0].status).toBe('canceled');
    }
  });

  it('uses the available bid after a stop gap', () => {
    const effect = onQuotes(start(), { [symbol]: at(2000, 125).snap }, { [symbol]: fallbackSpec(symbol) }, 0);
    expect(effect.account.trades[0].exit).toBe(125);
  });
});
