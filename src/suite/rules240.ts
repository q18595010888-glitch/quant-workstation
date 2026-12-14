import type { Candle } from "../engine/types";
export const minute = 60000,
  bar = 15 * minute;
export const spec = {
  M01: ["多周期回踩", 24],
  M02: ["收缩突破", 12],
  M03: ["极端费率反转", 16],
  M04: ["同业相对强弱", 24],
  D01: ["成交均价回归", 4],
  D02: ["布林回归", 6],
  D03: ["放量突破回测", 8],
  D04: ["持仓量背离", 4],
  S01: ["扫低扫高修复", 2],
  S02: ["强平冲击修复", 1],
  S03: ["主动成交衰竭", 1],
  S04: ["短周期多因子", 3],
  K3: ["上下影修复", 9],
  C4: ["周末均价修复", 48],
  C7: ["前日趋势回撤", 52],
  C8: ["费率价格背离", 30],
} as const;
export type Id = keyof typeof spec;
export const ids = Object.keys(spec) as Id[];
export const hold = (id: Id) => spec[id][1] * bar;
export function signals(
  b: Candle[],
  rate?: number,
): Partial<Record<Id, number>> {
  if (b.length < 96) return {};
  const end = b.at(-1)!,
    p = end.c,
    t = end.t + bar,
    h = (t % 86400000) / bar;
  if (
    !end.v ||
    b.some(
      (v, i) =>
        v.t !== t - (b.length - i) * bar ||
        !(v.c > 0 && v.l > 0 && v.o > 0 && v.h >= v.l && v.v >= 0),
    )
  )
    return {};
  const tail = (n: number, offset = 0) =>
    b.slice(-n - offset, offset ? -offset : undefined);
  const high = (n: number, o = 0) => Math.max(...tail(n, o).map((x) => x.h));
  const low = (n: number, o = 0) => Math.min(...tail(n, o).map((x) => x.l));
  const avg = (n: number) => tail(n).reduce((s, x) => s + x.c, 0) / n;
  const vw = (n: number) =>
    tail(n).reduce((s, x) => s + x.v * x.c, 0) /
    tail(n).reduce((s, x) => s + x.v, 0);
  const ret = (n: number) => p / tail(n)[0].o - 1;
  const avg20 = avg(20),
    sd = Math.sqrt(tail(20).reduce((s, x) => s + (x.c - avg20) ** 2, 0) / 20);

  const sign = Math.sign,
    prev = b.at(-2)!,
    up = high(16, 2),
    lo = low(16, 2);
  const imbalance = (v: Candle) =>
    v.tb == null || !v.v ? 0 : (2 * v.tb) / v.v - 1;
  const a = imbalance(prev),
    z = imbalance(end),
    dir = sign(ret(96)),
    v = tail(20, 1).reduce((s, x) => s + x.v, 0) / 20;
  const res: Partial<Record<Id, number>> = {
    M01: dir * ret(16) > 0 && dir * ret(4) < 0 && dir * ret(1) > 0 ? dir : 0,
    M02:
      high(8, 1) - low(8, 1) < 0.45 * (high(32, 1) - low(32, 1))
        ? +(p > high(8, 1)) - +(p < low(8, 1))
        : 0,
    M03:
      rate != null && Math.abs(rate) > 0.001 && rate * ret(4) < 0
        ? -sign(rate)
        : 0,
    D01: Math.abs(p / vw(16) - 1) > 0.012 ? sign(vw(16) - p) : 0,
    D02: Math.abs(p - avg20) > 2.2 * sd ? sign(avg20 - p) : 0,
    D03:
      prev.v > 1.8 * v
        ? prev.c > up && end.l <= up && p > up
          ? 1
          : prev.c < lo && end.h >= lo && p < lo
            ? -1
            : 0
        : 0,
    S01:
      +(end.l < low(8, 1) && p > low(8, 1) && p > end.o) -
      +(end.h > high(8, 1) && p < high(8, 1) && p < end.o),
    S03:
      Math.abs(a) > 0.45 && prev.v > v * 1.5 && a * z < 0 && a * ret(1) < 0
        ? -sign(a)
        : 0,
    S04:
      Math.abs(z) > 0.25 && z * ret(4) > 0 && z * ret(16) > 0 && end.v > 1.5 * v
        ? sign(z)
        : 0,
  };
  if (h % 32 === 3) {
    const o = tail(3)[0].o;
    res.K3 =
      +(Math.min(o, p) - low(3) > Math.abs(o - p)) -
      +(high(3) - Math.max(o, p) > Math.abs(o - p));
  }
  if (h === 24 && [0, 6].includes(new Date(t).getUTCDay()))
    res.C4 = sign(vw(24) - p);
  if (h === 12 && b.length >= 108) {
    const last = b.at(-13)!.c - b.at(-108)!.o,
      now = p - b.at(-12)!.o;
    res.C7 = last * now < 0 && Math.abs(now) < Math.abs(last) ? sign(last) : 0;
  }
  if (h === 64 && rate != null && rate * ret(64) < 0) res.C8 = sign(ret(64));
  return res;
}
