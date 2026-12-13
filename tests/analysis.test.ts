import { it, expect } from 'vitest';
import { Monitor, Replay, reserved, depthOf } from '../src/research/analysis';
import { parseQuote, type Quote } from '../src/research/core';
const symbol = 'BTCUSDT';
const q = (event: number, mid = 100, venue = 0, received = event + 10): Quote => ({
  symbol,
  venue,
  event,
  received,
  calibrated: true,
  bid: mid - 0.01,
  ask: mid + 0.01,
  bidQty: 1,
  askQty: 1,
});
it('keeps missing, negative and stale clocks separate', () => {
  const m = new Monitor();
  for (const x of [q(0), q(10, 100, 0, 5), q(20), q(30, 100, 0, 3030)]) m.add(x);
  expect(m.summary([symbol]).latency[0]).toMatchObject({
    n: 2,
    missing: 1,
    negative: 1,
    stale: 1,
    p50: 10,
    p95: 3000,
  });
});
it('pairs once and does not treat delivery inversion as leadership', () => {
  const m = new Monitor();
  for (const x of [
    q(100),
    q(100, 100, 2),
    q(200, 101, 2, 230),
    q(250, 101, 0, 340),
    q(400, 102, 0, 410),
    q(370, 102, 2, 420),
    q(500, 103, 0),
    q(2100, 103, 2),
  ])
    m.add(x);
  expect(m.summary([symbol]).lead[1]).toMatchObject({ n: 2, wins: 1, loss: 0 });
});
it('validates all five levels before computing notional imbalance', () => {
  const d = {
    e: 'depthUpdate',
    s: symbol,
    E: 100,
    b: [100, 99, 98, 97, 96].map((p) => [p, 2]),
    a: [101, 102, 103, 104, 105].map((p) => [p, 1]),
  };
  expect(depthOf(parseQuote(0, d, 130)!)).toMatchObject({ bid: 980, ask: 515 });
  d.b[3] = [100, 5];
  expect(depthOf(parseQuote(0, d, 130)!)).toBeUndefined();
});
function seed() {
  const r = new Replay(5, 2);
  for (let t = 10000; t < 21000; t += 250) r.add(q(t));
  r.add({ symbol, id: 1, event: 20900, received: 20910, buy: true, amount: 1, price: 99 });
  r.add({ ...q(21000, 99), bidQty: 4, levels: Array(5).fill([4, 1]) });
  return r;
}
it('never fills at signal, uses subsequent ask and bid and both costs', () => {
  const r = seed();
  expect(r.results().every((x) => x.signals === 1 && !x.fills && x.net === null)).toBe(true);
  r.add(q(21200, 99));
  r.add(q(21600, 100.1));
  const a = r.results()[0];
  expect(a.n).toBe(1);
  expect(a.net).toBeCloseTo((100.09 / 99.01 - 1) * 10000 - 7 * (1 + 100.09 / 99.01));
  expect(
    r
      .results()
      .filter((x) => x.delay === 500)
      .every((x) => !x.fills),
  ).toBe(true);
});
it('does not close at a fabricated price on gaps or at end of input', () => {
  const r = seed();
  r.add(q(21700, 99));
  expect(r.results().every((x) => x.incomplete === 1 && !x.n)).toBe(true);
  r.add(q(30000, 101));
  expect(r.results().every((x) => x.incomplete === 1 && !x.n)).toBe(true);
});
it('keeps reserved January and uncalibrated legacy rows out of ranking', () => {
  const r = new Replay(5, 2);
  expect(reserved(Date.UTC(2026, 11, 31, 16))).toBe(true);
  r.add(q(Date.UTC(2027, 0, 31, 23)));
  expect(r.results()).toEqual([]);
  r.add({ ...q(1000), calibrated: undefined });
  expect(r.excluded).toBe(2);
});
