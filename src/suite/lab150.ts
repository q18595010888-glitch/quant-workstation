import source from "./daily150.json";
type Asset = keyof typeof source;
export const days = source.BTC.map((b) => b.date);
export const methods = [
  "固定多",
  "三日重建",
  "持续对冲",
  "正费持有",
  "七日趋势",
  "双周期",
  "费率冲击",
  "三日趋势",
  "十四日趋势",
  "相对强弱",
] as const;
export type Method = (typeof methods)[number];
export const jobs = (["BTC", "ETH"] as Asset[]).flatMap((asset) =>
  methods
    .filter((m) => asset === "BTC" || m !== "相对强弱")
    .map((method) => ({ asset, method })),
);
export type Job = (typeof jobs)[number];
export const label = (j: Job) =>
  (j.method === "相对强弱" ? "BTC/ETH" : j.asset) + " · " + j.method;
const sum = (x: number[]) => x.reduce((s, v) => s + v, 0);
const mean = (x: number[]) => (x.length ? sum(x) / x.length : 0);
const div = (a: number, b: number) => (b > 0 ? a / b : null);
export function replay(job: Job, start: number, end: number, data = source) {
  const { asset, method: m } = job,
    a = data[asset],
    e = data.ETH;
  const hedge = ["三日重建", "持续对冲", "正费持有"].includes(m),
    pair = m === "相对强弱";
  const warm = m === "十四日趋势" ? 14 : 7;
  if (start < 0 || end >= a.length || start + warm >= end)
    throw Error("数据范围不足");
  function change(series: typeof a, i: number, n: number) {
    return series[i - 1].close / series[i - n].open - 1;
  }
  function target(i: number) {
    if (i === end) return 0;
    const r = change(a, i, 7),
      past = a.slice(i - 7, i).map((x) => x.rate);
    switch (m) {
      case "固定多":
        return 1;
      case "三日重建":
      case "持续对冲":
        return -1;
      case "正费持有":
        return sum(past) > 0 ? -1 : 0;
      case "费率冲击":
        return Math.abs(past[6]) > 2 * sum(past.slice(0, 6).map(Math.abs))
          ? -Math.sign(past[6])
          : 0;
      case "相对强弱":
        return Math.sign(r - change(e, i, 7));
      case "双周期":
        return r * change(a, i, 3) > 0 ? Math.sign(r) : 0;
      default:
        return Math.sign(
          change(a, i, m === "三日趋势" ? 3 : m === "十四日趋势" ? 14 : 7),
        );
    }
  }
  const daily = Array(end - start).fill(0) as number[];
  let pos = 0,
    j = 0,
    carry = 0;
  const entry = (i: number) =>
    hedge ? [a[i].q, a[i].p] : pair ? [a[i].p, e[i].p] : [a[i].p];
  function legs(i: number) {
    const x = a[i],
      y = e[i],
      b = a[j],
      z = e[j];
    const u = hedge ? b.q : pair ? 2 * b.p : b.p;
    return {
      gross:
        10000 *
        ((pos * (x.p - b.p)) / u +
          (hedge
            ? (x.q - b.q) / u
            : pair
              ? (-pos * (y.p - z.p)) / (2 * z.p)
              : 0)),
      fee:
        (5 * x.p) / u +
        (hedge ? (10 * x.q) / u : pair ? (5 * y.p) / (2 * z.p) : 0),
      slip: 2 * (x.p / u + (hedge ? x.q / u : pair ? y.p / (2 * z.p) : 0)),
      fund: 10000 * pos * (-x.cash / u + (pair ? y.cash / (2 * z.p) : 0)),
    };
  }
  function close(i: number) {
    const b = legs(j),
      x = legs(i),
      fee = b.fee + x.fee,
      slip = b.slip + x.slip,
      net = x.gross - fee - slip + carry;
    return {
      signal: a[j].date + " 00:00",
      entry: a[j].date + " 01:00",
      exit: a[i].date + " 01:00",
      direction: hedge
        ? "多现空永"
        : pair
          ? pos > 0
            ? "多BTC空ETH"
            : "空BTC多ETH"
          : pos > 0
            ? "多"
            : "空",
      inPrice: entry(j).join("/"),
      outPrice: entry(i).join("/"),
      reason:
        i === end
          ? "期末"
          : m === "三日重建" || m === "费率冲击"
            ? "到期"
            : "信号改变",
      regime: change(a, j, 7) > 0 ? "上涨" : "非上涨",
      gross: x.gross,
      fee,
      slip,
      funding: carry,
      afterFee: x.gross - fee,
      afterSlip: x.gross - fee - slip,
      net,
      stress: net - slip,
    };
  }
  const trades: ReturnType<typeof close>[] = [];
  for (let i = start + warm; i <= end; i++) {
    if (!a[i].ok || (pair && !e[i].ok)) throw Error("执行窗口数据缺失");
    const d = target(i);
    if (
      pos &&
      (d !== pos || (m === "三日重建" && i - j === 3) || m === "费率冲击")
    ) {
      trades.push(close(i));
      const x = legs(i);
      daily[i - start - 1] -= x.fee + x.slip;
      pos = 0;
    }
    if (!pos && d) {
      j = i;
      pos = d;
      carry = 0;
      const x = legs(i);
      daily[i - start] -= x.fee + x.slip;
    }
    if (pos) {
      const x = legs(i);
      carry += x.fund;
      daily[i - start] += legs(i + 1).gross - x.gross + x.fund;
    }
  }
  return { trades, daily };
}
export type Run = ReturnType<typeof replay>;
// Joint null: resample the same weeks for all rules to retain cross-strategy dependence.
export function familyTest(runs: Run[]) {
  const n = runs[0].daily.length;
  const series = runs.map(({ daily }) => {
    const m = mean(daily),
      sd = Math.sqrt(mean(daily.map((x) => (x - m) ** 2)));
    return { z: sd ? m / sd : 0, r: daily.map((v) => (sd ? (v - m) / sd : 0)) };
  });
  let seed = 1301;
  const max = Array.from({ length: 499 }, () => {
    const picks: number[] = [];
    while (picks.length < n) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const i = Math.floor((seed / 4294967296) * n);
      for (let k = 0; k < 7 && picks.length < n; k++) picks.push((i + k) % n);
    }
    return Math.max(
      0,
      ...series.map((s) => picks.reduce((v, i) => v + s.r[i], 0) / n),
    );
  });
  return series.map((s) => (1 + max.filter((x) => x >= s.z).length) / 500);
}
function drawdown(x: number[]) {
  let peak = 0,
    v = 0,
    dd = 0;
  for (const n of x) {
    v += n;
    peak = Math.max(peak, v);
    dd = Math.max(dd, peak - v);
  }
  return dd;
}
export function assess({ trades: t, daily }: Run) {
  const n = t.length,
    x = t.map((r) => r.net),
    wins = x.filter((v) => v > 0).sort((a, b) => b - a),
    loss = x.filter((v) => v < 0).map((v) => -v);
  let streak = 0,
    max = 0;
  for (const v of x) {
    streak = v < 0 ? streak + 1 : 0;
    max = Math.max(streak, max);
  }
  const mu = mean(daily),
    dd = drawdown(daily),
    annual = mu * 365;
  const costs = sum(t.map((v) => v.fee + v.slip));
  return {
    n,
    net: div(sum(x), n),
    stress: div(sum(t.map((v) => v.stress)), n),
    total: sum(x),
    dd,
    pf: div(sum(wins), sum(loss)),
    payoff: div(mean(wins), mean(loss)),
    streak: max,
    positive: div(100 * wins.length, n),
    sharpe: div(
      mu * Math.sqrt(365),
      Math.sqrt(mean(daily.map((v) => (v - mu) ** 2))),
    ),
    sortino: div(
      mu * Math.sqrt(365),
      Math.sqrt(mean(daily.map((v) => Math.min(v, 0) ** 2))),
    ),
    calmar: div(annual, dd),
    top5: div(100 * sum(wins.slice(0, 5)), sum(wins)),
    costRatio: div(costs * 100, sum(t.map((v) => Math.max(0, v.gross)))),
    gross: div(sum(t.map((v) => v.gross)), n),
    fees: div(sum(t.map((v) => v.fee)), n),
    slip: div(sum(t.map((v) => v.slip)), n),
    funding: div(sum(t.map((v) => v.funding)), n),
  };
}
// Reproducible circular blocks. Diagnostic only, not an admission rule.
export function stress(run: Run) {
  let seed = 150;
  function pick(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * n);
  }
  function blocks(x: number[], length: number) {
    const r: number[] = [];
    while (r.length < x.length) {
      const p = pick(x.length);
      for (let j = 0; j < length && r.length < x.length; j++)
        r.push(x[(p + j) % x.length]);
    }
    return r;
  }
  const x = run.trades.map((v) => v.net),
    a: number[] = [],
    b: number[] = [];
  if (x.length < 3) return null;
  for (let k = 0; k < 1000; k++) {
    a.push(mean(blocks(x, 3)));
    b.push(drawdown(blocks(run.daily, 7)));
  }
  a.sort((a, b) => a - b);
  b.sort((a, b) => a - b);
  return { low: a[25], high: a[974], dd95: b[949] };
}
