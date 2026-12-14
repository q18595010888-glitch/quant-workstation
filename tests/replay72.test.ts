import { expect, it } from "vitest";
import { replay72, stats72 } from "../src/suite/replay72";
it("matches frozen reports 02 and 03", () => {
  const groups = replay72(7);
  for (const [name, value] of Object.entries({
    BTC趋势: 86.08,
    ETH趋势: 88.16,
    相对强弱: -22.94,
    固定配对: -25.26,
    BTC多: -62.62,
    ETH多: -40.07,
    BTC常驻: -33.25,
    ETH常驻: -34.56,
  })) {
    const r = stats72(groups.get(name)!);
    expect(r?.n).toBe(52);
    expect(r?.net).toBeCloseTo(value, 2);
    expect(stats72(replay72(7, 4).get(name)!)?.net).toBeCloseTo(r!.stress, 7);
  }
  for (const s of ["BTC", "ETH"])
    expect(stats72(groups.get(s + "条件")!)).toBeNull();
});
