import { it, expect } from "vitest";
import {
  advance,
  start,
  trade,
  universe,
  interrupt,
  result,
  liquid,
} from "../src/suite/match240";
import { signals, bar } from "../src/suite/rules240";
import { fresh } from "../src/suite/forward200";
import { migrate } from "../src/suite/import240";
const m = { symbol: "XYZUSDT", volume: 3e8, step: 0.1, min: 5, minQty: 0.1 };
const quote = (t: number, b = 100) => ({ t, b, a: b + 0.01, bq: 30, aq: 30 });
const begin = () => start("S04", m, quote(100), 100, 1, 100);
const p = { t: 200, id: 1, price: 100, sell: true, qty: 31 };
it("requires live USDT perp specs and sufficient liquidity", () => {
  const info = {
    ...m,
    status: "TRADING",
    contractType: "PERPETUAL",
    marginAsset: "USDT",
    quoteAsset: "USDT",
    filters: [{ filterType: "LOT_SIZE", minQty: 0.1, stepSize: 0.1 }],
  };
  const pick = (x: object) =>
    universe(
      [{ ...info, ...x }],
      [{ symbol: m.symbol, quoteVolume: m.volume }],
    );
  expect(pick({})).toHaveLength(1);
  expect(pick({ marginAsset: "USDC" })).toHaveLength(0);
  expect(pick({ status: "BREAK" })).toHaveLength(0);
  expect(liquid(quote(1), 4000)).toBe(false);
  expect(liquid({ ...quote(1), bq: 1 }, 5)).toBe(false);
});
it("only confirmed prints past visible queue can fill. duplicates ignored", () => {
  const a = begin(),
    [x, y, z] = a.lanes;
  expect(x.qty).toBe(a.size);
  trade(a, { ...p, sell: false });
  expect(y.qty).toBe(0);
  trade(a, { ...p, id: 2 });
  trade(a, { ...p, id: 2 });
  expect(y.qty).toBe(1);
  expect(z.qty).toBe(1);
  advance(a, quote(30100), 30100);
  expect(y.order?.round).toBe(1);
  advance(a, quote(60100), 60100);
  expect(y.cancels).toBe(2);
  expect(y.qty).toBe(1);
  advance(a, quote(a.due, 102), a.due);
  expect(y.done).toBe(true);
  expect(z.order?.buy).toBe(false);
  trade(a, { ...p, t: a.due + 5, id: 3, sell: false, price: 102.01 });
  expect(z.done).toBe(true);
  expect(result(a, [])[2].fee).toBeCloseTo(202.01 * 0.0002);
  expect(result(a, null)[0].net).toBeNull();
  expect(
    result(a, [{ t: 300, rate: 0.001, markPrice: 100 }])[1].funding,
  ).toBeCloseTo(-0.1);
});
it("missed opportunities remain in the comparison", () => {
  const a = begin();
  advance(a, quote(61000), 61000);
  advance(a, quote(a.due, 101), a.due);
  expect(result(a, []).map((x) => x.filled)).toEqual([1, 0, 0]);
  expect(result(a, [])[1].net).toBe(0);
});
it("disconnect prevents late fills and stop exits partial size immediately", () => {
  const a = begin();
  trade(a, p);
  interrupt(a, 300);
  trade(a, { ...p, t: 500, id: 2 });
  expect(a.lanes[1].qty).toBe(1);
  advance(a, quote(600, 97), 600);
  expect(a.lanes.every((x) => x.done && x.reason === "止损")).toBe(true);
});
it("short maker order consumes aggressive buys only", () => {
  const a = start("M03", m, quote(100), 100, -1, 100);
  trade(a, { ...p, price: 100.01, sell: false });
  expect(a.lanes[2].qty).toBe(1);
  advance(a, quote(300, 104), 300);
  expect(result(a, [])[2].net!).toBeLessThan(0);
});
it("long accounts migrate once and never start automatically", () => {
  const accounts = [fresh("BTCUSDT"), fresh("ETHUSDT")];
  const original = structuredClone(accounts);
  original[0].run = true;
  original[0].pos = { qty: 5, p: 100, side: 1, signal: 123, time: 1000 };
  const json = JSON.stringify({
    version: "2.3.0",
    accounts: original,
    history: [],
  });
  const b = migrate(json, { accounts, history: [] });
  expect(b.accounts[0].run).toBe(false);
  expect(b.accounts[0].pos?.qty).toBe(5);
  expect(() => migrate(json, b)).toThrow();
  expect(() => migrate("{}", { accounts, history: [] })).toThrow();
});
it("rejects gaps and uses only supplied closed candles", () => {
  const rows = Array.from({ length: 112 }, (_, i) => ({
    t: i * bar,
    o: 100,
    c: 100,
    h: 101,
    l: 99,
    v: 5,
    tb: 2,
  }));
  rows[111].c = 99;
  expect(signals(rows, 0.002).M03).toBe(-1);
  rows[5].t = 0;
  expect(signals(rows, 0.002)).toEqual({});
});
