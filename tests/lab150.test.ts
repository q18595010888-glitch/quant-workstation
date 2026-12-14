import { it, expect } from "vitest";
import {
  jobs,
  days,
  assess,
  replay,
  stress,
  familyTest,
} from "../src/suite/lab150";
import data from "../src/suite/daily150.json";
it("checks time boundaries and reconciles daily NAV to all trades", () => {
  expect(days.at(-1)).toBe("2026-12-12");
  for (const job of jobs) {
    const run = replay(job, 0, days.length - 1);
    expect(run.daily.reduce((s, v) => s + v, 0)).toBeCloseTo(
      assess(run).total,
      6,
    );
    for (const t of run.trades) {
      expect(t.entry > t.signal && t.entry < t.exit).toBe(true);
      expect(t.afterSlip + t.funding).toBeCloseTo(t.net, 8);
      expect(t.stress).toBeLessThan(t.net);
    }
  }
});
it("future changes cannot affect previous accruals", () => {
  const changed = structuredClone(data);
  for (const a of [changed.BTC, changed.ETH])
    for (const x of a.slice(121)) {
      x.close *= 4;
      x.rate *= -1;
      x.p *= 2;
      x.cash *= 3;
    }
  for (const j of jobs)
    expect(replay(j, 0, 200, changed).daily.slice(0, 120)).toEqual(
      replay(j, 0, 200).daily.slice(0, 120),
    );
});
it("carry accrues short-side settlement only between entry and exit", () => {
  const run = replay({ asset: "BTC", method: "持续对冲" }, 0, 9);
  const x = data.BTC;
  expect(run.trades[0].funding).toBeCloseTo(
    ((x[7].cash + x[8].cash) * 10000) / x[7].q,
  );
  expect(stress(run)).toBeNull();
});
it("missing execution data rejected, short sample not ranked as zero", () => {
  const changed = structuredClone(data);
  changed.BTC[10].ok = false;
  expect(() => replay(jobs[0], 0, 20, changed)).toThrow();
  const empty = { daily: [0, 0], trades: [] };
  expect(assess(empty).net).toBeNull();
  expect(familyTest([empty])).toEqual([1]);
});
