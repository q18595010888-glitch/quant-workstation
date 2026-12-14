import data from "./windows72.json";
type Bar = (typeof data)[number];
export function replay72(days: 3 | 5 | 7, slip = 2, input = data) {
  const index = [3, 5, 7].indexOf(days);
  function leg(b: Bar, d: number, spot = false) {
    const p = spot ? b.spot : b.start,
      q = spot ? b.exitSpot : b.end;
    return [
      d * (q - p) * 10000,
      (p + q) * (spot ? 10 : 5),
      (p + q) * slip,
      spot ? 0 : -d * b.funding * 10000,
    ].map((x) => x / (spot ? b.spot : b.start));
  }
  const groups = new Map<string, Tick[]>();
  type Tick = {
    date: string;
    gross: number;
    fee: number;
    impact: number;
    cash: number;
    net: number;
    stress: number;
    regime: string;
    direction: string;
  };
  for (const b of input) {
    const change = b.move[index];
    function push(
      name: string,
      direction: string,
      legs: number[][],
      active = true,
    ) {
      const list = groups.get(name) ?? [];
      groups.set(name, list);
      if (!active) return;
      const [gross, fee, impact, cash] = legs[0].map((_, i) =>
        legs.reduce((s, l) => s + l[i], 0),
      );
      const net = gross - fee - impact + cash;
      list.push({
        date: b.date,
        gross,
        fee,
        impact,
        cash,
        net,
        stress: net - impact,
        regime: change > 0 ? "上涨" : change < 0 ? "下跌" : "持平",
        direction,
      });
    }
    push(
      b.asset + "趋势",
      change > 0 ? "多" : "空",
      [leg(b, Math.sign(change))],
      change !== 0,
    );
    push(b.asset + "多", "多", [leg(b, 1)]);
    const pair = [
      leg(b, 1, true),
      leg(b, -1).map((x) => (x * b.start) / b.spot),
    ];
    push(b.asset + "常驻", "多现空永", pair);
    push(b.asset + "条件", "多现空永", pair, b.estimate > 38);
    if (b.asset === "BTC") {
      const e = input.find((x) => x.asset === "ETH" && x.date === b.date);
      if (!e) throw Error("缺失 ETH 配对窗口");
      for (const [name, d] of [
        ["相对强弱", Math.sign(change - e.move[index])],
        ["固定配对", 1],
      ] as const)
        push(
          name,
          d > 0 ? "多 BTC 空 ETH" : "空 BTC 多 ETH",
          [leg(b, d), leg(e, -d)].map((l) => l.map((x) => x / 2)),
          d !== 0,
        );
    }
  }
  return groups;
}
export type Trades =
  ReturnType<typeof replay72> extends Map<string, infer T> ? T : never;
export function stats72(rows: Trades) {
  if (!rows.length) return null;
  const avg = (key: "net" | "gross" | "fee" | "impact" | "cash" | "stress") =>
    rows.reduce((a, r) => a + r[key], 0) / rows.length;
  let equity = 0,
    peak = 0,
    dd = 0;
  for (const r of rows) {
    equity += r.net;
    peak = Math.max(peak, equity);
    dd = Math.max(dd, peak - equity);
  }
  return {
    n: rows.length,
    gross: avg("gross"),
    fee: avg("fee"),
    impact: avg("impact"),
    cash: avg("cash"),
    net: avg("net"),
    stress: avg("stress"),
    dd,
    positive: (100 * rows.filter((r) => r.net > 0).length) / rows.length,
  };
}
