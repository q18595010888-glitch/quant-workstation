import { it, expect } from "vitest";
import {
  fresh,
  signal,
  DAY,
  HOUR,
  applyQuote,
  sealed,
  isDue,
} from "../src/suite/forward200";
import rows from "../src/suite/sessions208.json";
import { median } from "simple-statistics";
const d = Date.UTC(2026, 11, 13),
  t = d + HOUR;
it("closed daily bars only, including weekend", () => {
  const bars = Array.from({ length: 15 }, (_, i) => ({
    t: d + (i - 14) * DAY,
    o: 100,
    h: 102,
    l: 1,
    c: i === 14 ? 1 : 101,
    v: 4,
  }));
  expect(signal(bars, t)).toBe(1);
  expect(() => signal(bars.slice(1), t)).toThrow();
  expect(() =>
    signal(
      bars.map((b) => ({ ...b, t: b.t + 45 * DAY })),
      t + 45 * DAY,
    ),
  ).toThrow();
});
it("paper isolation, one daily decision, pause and settlement", () => {
  const a = fresh("BTCUSDT"),
    b = fresh("ETHUSDT");
  a.run = true;
  expect(isDue(a, t + 300000)).toBe(false);
  expect(() => applyQuote(a, t, 1, 99, 100, 4, [], false)).toThrow();
  applyQuote(a, t, 1, 99, 100, 100, [], false);
  expect(isDue(a, t + 1)).toBe(false);
  expect(b.pos).toBeNull();
  applyQuote(
    a,
    t + DAY,
    -1,
    101,
    102,
    100,
    [8, 16, 24].map((i) => ({ t: d + i * HOUR, rate: 0.0001, markPrice: 100 })),
    true,
  );
  expect(a.pos).toBeNull();
  expect(a.trades[0].net).toBeCloseTo(5 - 1005 * 0.0007 - 0.15);
});
it("unpriced funding is never recorded as zero and holdout is excluded", () => {
  const a = fresh("BTCUSDT");
  a.run = true;
  applyQuote(a, t, -1, 100, 101, 100, [], false);
  applyQuote(a, t + DAY, 1, 98, 99, 100, [], false);
  expect(a.trades[0].net).toBeNull();
  expect(sealed(Date.UTC(2027, 0, 31))).toBe(true);
  expect(() =>
    applyQuote(a, Date.UTC(2027, 0, 2, 1), 1, 100, 101, 100, [], false),
  ).toThrow();
});
it("24 rules with two instruments each", () => {
  expect(rows.length).toBe(48);
  expect(new Set(rows.map((x) => x.rule)).size).toBe(24);
  expect(rows.filter((x) => x.status === "淘汰").length).toBe(43);
  expect(median(rows.map((x) => x.net))).toBeLessThan(0);
});
