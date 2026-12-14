import { it, expect } from 'vitest';
import { Suite, type Track } from '../src/suite/suite';
import { Grid } from '../src/suite/grid';
import { create, settings, processQuote, propose, funding, pause, sweep } from '../src/suite/account';
import { session, type Idea } from '../src/suite/rules';
import type { Quote } from '../src/research/core';
import type { SymbolSpec } from '../src/engine/types';
const t = Date.UTC(2026, 11, 14, 14, 30),
  symbol = 'BTCUSDT';
const spec = { symbol, stepSize: 0.001, minQty: 0.001, minNotional: 5, maxLeverage: 10 } as SymbolSpec;
const q = (dt: number, size = 2): Quote => ({
  symbol,
  venue: 0,
  event: t + dt,
  received: t + dt,
  bid: 99,
  ask: 101,
  bidQty: size,
  askQty: size,
  book: [[99, size, 101, size]],
  calibrated: true,
  rules: spec,
});
const x: Idea = { i: 0, s: 1, symbol, t, m: 100, state: '震荡', period: '全天', scale: 5, v: '1.0.0' };
function setup(s = 1) {
  const a = create({ ...settings(), margin: 100, hold: 1 }),
    marks = new Map([[symbol, q(0)]]);
  a.run = true;
  propose(a, { ...x, s }, q(0), spec, marks, 0);
  function tick(dt: number, size = 2) {
    const r = q(dt, size);
    marks.set(symbol, r);
    processQuote(a, r, spec, marks, true);
  }
  return { a, tick };
}
it('does not trade on signal or before delay, cancels on pause', () => {
  const { a, tick } = setup();
  tick(0);
  tick(249);
  expect(a.fills).toBe(0);
  pause(a, '暂停');
  tick(500);
  expect(a.fills).toBe(0);
  expect(a.cancelled).toBe(1);
});
it('limits sweep to visible quantities', () => {
  expect(
    sweep(
      {
        ...q(1, 0.5),
        book: [
          [99, 0.5, 101, 0.5],
          [98, 0.5, 102, 0.5],
        ],
      },
      1,
      2,
      0,
      0.001,
    ),
  ).toMatchObject({ qty: 1, price: 101.5 });
});
it.each([1, -1])('reconciles late settlement after split close exactly once for side %s', (s) => {
  const { a, tick } = setup(s);
  tick(300);
  const qty = a.positions[0].qty;
  tick(1300);
  tick(1550, 0.2);
  expect(a.positions[0].qty).toBeCloseTo(qty - 0.2);
  const point = { t: t + 900, rate: 0.001, markPrice: 100 };
  funding(a, symbol, [point, point]);
  tick(1700);
  funding(a, symbol, [point]);
  expect(a.deals.length).toBe(2);
  expect(a.deals.reduce((n, d) => n + d.fund, 0)).toBeCloseTo(-s * 0.1 * qty);
  expect(a.balance).toBeCloseTo(a.config.capital + a.deals.reduce((n, d) => n + d.net, 0));
});
it('requires unique aggressor volume beyond queue for a passive fill', () => {
  const b = new Suite(),
    a = b.state.accounts[8];
  a.run = true;
  a.config.margin = 100;
  b.accept(q(0), spec, true);
  propose(a, { ...x, i: 8 }, q(0), spec, b.marks, 0);
  b.accept(q(300), spec, true);
  const trade = { symbol, received: t + 420, event: t + 410, id: 1, price: 99, amount: 2, buy: false };
  b.accept(trade, spec, true);
  b.accept(trade, spec, true);
  expect(a.fills).toBe(0);
  b.accept({ ...trade, id: 2, amount: 0.25 }, spec, true);
  expect(a.positions[0].qty).toBe(0.25);
  expect(a.orders).toHaveLength(0);
});
it('keeps gaps empty and quarantines January', () => {
  const b = new Suite(),
    track: Track = { ...x, rev: 1, cost: 10, values: [], best: 0, worst: 0, gap: false };
  b.pending(track);
  b.accept(q(0), spec, true);
  b.accept({ ...q(1000), calibrated: false }, spec, true);
  b.accept(q(5100), spec, true);
  expect(track.values).toEqual([null, null, 0]);
  expect(track.gap).toBe(true);
  b.accept(q(Date.UTC(2027, 0, 2) - t), spec, true);
  expect(b.marks.get(symbol)?.event).toBe(t + 5100);
});
it('locks S10 and preserves separate batches and blank risk settings', () => {
  const b = new Suite();
  expect(b.command({ op: 'start', index: 9 }, '')).toContain('未接入');
  expect(b.state.accounts[1].config.margin).toBe(500);
  expect(b.command({ op: 'start', index: 1 }, '全局暂停')).toBe('全局暂停');
  b.command({ op: 'reset', index: 0 }, '');
  expect(b.state.accounts[0].revision).toBe(2);
  expect(b.state.accounts[1].revision).toBe(1);
  expect(b.state.accounts[0].config).toMatchObject({ stop: 0, daily: 0 });
});
it('holds daily loss gate across next quote', () => {
  const { a, tick } = setup();
  a.config.daily = 0.1;
  tick(300);
  tick(1400);
  tick(1800);
  expect(a.run).toBe(false);
  expect(a.realized).toBeLessThan(-0.1);
});
it('rejects unversioned snapshots for experiments', () => {
  const g = new Grid(5, 2);
  g.push({ ...q(0), rules: undefined });
  g.push(q(1000));
  expect(g.finish(t)).toMatchObject({ skipped: 1, count: 1 });
  expect(g.finish(t).results).toHaveLength(36);
});
it('uses local exchange clock for sessions', () => {
  expect(session('NVDAUSDT', t)).toBe('正盘');
  expect(session('SAMSUNGUSDT', t)).toBe('非正盘');
  expect(session('SKHYNIXUSDT', Date.UTC(2026, 11, 31, 1))).toBe('节假日');
  expect(session('NVDAUSDT', Date.UTC(2026, 11, 24, 18))).toBe('非正盘');
});

import { exportDeal } from '../src/suite/account';
it.each([1, -1])('exports reference prices and reconciles sequential costs %s', (s) => {
  const { a, tick } = setup(s);
  tick(300);
  tick(1500);
  tick(1800);
  const d = exportDeal(a.deals[0], 3, '待核对');
  expect(d.入场参考价).toBeCloseTo(s === 1 ? 101 : 99);
  expect(d.退出参考价).toEqual(s === 1 ? 99 : 101);
  expect(d.毛收益bp).toBeGreaterThan(d.扣手续费后bp);
  expect(d.扣手续费后bp).toBeGreaterThan(d.再扣滑点后bp);
  expect(d.计入资金费后bp).toBeCloseTo(a.deals[0].bp);
  expect(d.批次).toBe(3);
});

it('runs one strategy without editing, remembers custom settings on restart', () => {
  const b = new Suite();
  b.state.accounts[0].config.margin = 0;
  b.state.accounts[1].config.margin = 150;
  const a = new Suite(b.state);
  expect(a.state.accounts[0].config.margin).toBe(500);
  expect(a.state.accounts[1].config.margin).toBe(150);
  expect(a.state.accounts.every((x) => !x.run)).toBe(true);
});
