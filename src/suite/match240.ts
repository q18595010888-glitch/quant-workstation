import { hold, type Id } from "./rules240";
export type Quote = { t: number; b: number; a: number; bq: number; aq: number };
export type Print = {
  t: number;
  id: number;
  price: number;
  qty: number;
  sell: boolean;
};
export type Market = {
  symbol: string;
  step: number;
  min: number;
  minQty: number;
  volume: number;
};
export function universe(raw: any[], ticker: any[]) {
  const vols = new Map(ticker.map((x) => [x.symbol, Number(x.quoteVolume)]));
  return raw
    .filter(
      (s) =>
        s.status === "TRADING" &&
        ["PERPETUAL", "TRADIFI_PERPETUAL", "TRADFI_PERPETUAL"].includes(
          s.contractType,
        ) &&
        s.quoteAsset === "USDT" &&
        s.marginAsset === "USDT" &&
        /^[A-Z0-9_]+USDT$/.test(s.symbol),
    )
    .map((s) => {
      const lot = s.filters.find((v: any) => v.filterType === "LOT_SIZE");
      return {
        symbol: String(s.symbol),
        volume: vols.get(s.symbol) || 0,
        step: Number(lot?.stepSize),
        minQty: Number(lot?.minQty),
        min: Number(
          s.filters.find((v: any) => v.filterType === "MIN_NOTIONAL")
            ?.notional ?? 5,
        ),
      };
    })
    .filter(
      (v) => v.volume >= 1e7 && v.step > 0 && v.minQty > 0 && v.min <= 500,
    )
    .sort((a, b) => b.volume - a.volume)
    .slice(0, 30);
}
export function valid(q: Quote, t: number) {
  return (
    t >= q.t &&
    t - q.t < 3000 &&
    q.b > 0 &&
    q.a > q.b &&
    q.aq > 0 &&
    q.bq > 0 &&
    [q.a, q.bq, q.aq].every(Number.isFinite)
  );
}
export function liquid(q: Quote, t: number) {
  return (
    valid(q, t) &&
    q.a / q.b <= 1.0006 &&
    Math.min(q.b * q.bq, q.a * q.aq) >= 1500
  );
}
type Order = {
  limit: number;
  ahead: number;
  at: number;
  buy: boolean;
  round: number;
};
function lane(mode: string) {
  return {
    mode,
    order: null as Order | null,
    filled: 0,
    qty: 0,
    value: 0,
    proceeds: 0,
    fees: 0,
    slip: 0,
    maker: 0,
    wait: 0,
    cancels: 0,
    done: false,
    exit: false,
    reason: "",
    lastFill: 0,
    fills: [] as { t: number; qty: number; price: number; maker: boolean }[],
    adverse: null as number | null,
  };
}
type Lane = ReturnType<typeof lane>;
export function start(
  id: Id,
  m: Market,
  q: Quote,
  t: number,
  d: number,
  signal: number,
) {
  if (!liquid(q, t) || Math.abs(d) !== 1) throw Error("盘口不可用");
  const size = Math.floor(500 / q.a / m.step) * m.step;
  if (!(size >= m.minQty && size * q.b >= m.min)) throw Error("最小委托限制");
  const trial = {
    id,
    symbol: m.symbol,
    step: m.step,
    size,
    d,
    signal,
    begin: t,
    interrupted: false,
    exitInterrupted: false,
    due: signal + hold(id),
    lanes: ["A", "B", "C"].map(lane),
    last: 0,
  };
  advance(trial, q, t);
  return trial;
}
export type Trial = ReturnType<typeof start>;
function cancel(x: Lane, t: number) {
  if (x.order) {
    x.cancels++;
    x.wait += t - x.order.at;
    x.order = null;
  }
}
function fill(
  x: Lane,
  d: number,
  p: number,
  n: number,
  t: number,
  maker: boolean,
) {
  const gross = n * p;
  x.fees += gross * (maker ? 0.0002 : 0.0005);
  if (maker) x.maker += gross;
  else x.slip += gross * 0.0002;
  if (x.exit) {
    x.proceeds += gross;
    x.qty = Math.max(0, x.qty - n);
    if (x.qty < 1e-10) {
      x.done = true;
      x.qty = 0;
    }
  } else {
    x.value += gross;
    x.filled += n;
    x.qty += n;
    x.lastFill = t;
    x.adverse = null;
  }
  x.fills.push({ t, price: p, qty: (x.exit ? -1 : 1) * n * d, maker });
}
export function trade(a: Trial, p: Print) {
  if (
    !Number.isSafeInteger(p.id) ||
    p.id <= a.last ||
    p.qty <= 0 ||
    !Number.isFinite(p.qty) ||
    !Number.isFinite(p.t)
  )
    return;
  a.last = p.id;
  for (const x of a.lanes) {
    const o = x.order;
    if (
      !o ||
      p.t <= o.at ||
      p.t - o.at >= 30000 ||
      o.buy !== p.sell ||
      p.price !== o.limit
    )
      continue;
    const usable = p.qty - o.ahead;
    o.ahead = Math.max(0, -usable);
    if (usable <= 0) continue;
    const left = x.exit ? x.qty : a.size - x.qty,
      n = Math.min(left, Math.floor((usable + 1e-12) / a.step) * a.step);
    if (n > 0) fill(x, a.d, o.limit, n, p.t, true);
    if (left - n < 1e-10) {
      x.wait += p.t - o.at;
      x.order = null;
    }
  }
}
export function advance(a: Trial, q: Quote, t: number, force = false) {
  if (!valid(q, t)) return;
  for (const x of a.lanes) {
    if (x.done) continue;
    const px = a.d > 0 ? q.b : q.a;
    const stop = x.qty > 0 && a.d * (px / (x.value / x.filled) - 1) <= -0.015;
    if (x.lastFill && x.adverse === null && t - x.lastFill >= 60000)
      x.adverse = a.d * (px / (x.value / x.filled) - 1) * 10000;
    if (force || stop || t >= a.due) {
      if (!x.exit || force || stop) cancel(x, t);
      x.exit = true;
      if (!x.reason || force || stop)
        x.reason = force ? "手动退出" : stop ? "止损" : "到期";
      if (!x.qty) {
        x.done = true;
        continue;
      }
    }
    if (!x.exit && (a.interrupted || x.filled >= a.size - 1e-10)) continue;
    const buy = x.exit ? a.d < 0 : a.d > 0;
    const maker = x.exit
      ? x.mode === "C" && x.reason === "到期"
      : x.mode !== "A";
    if (maker) {
      const old = x.order,
        base = x.exit ? a.due : a.begin;
      if (old && t - old.at < 30000 && t - base < 60000) continue;
      cancel(x, t);
      if (
        t - base < 60000 &&
        (!old || old.round === 0) &&
        !(x.exit && a.exitInterrupted)
      ) {
        x.order = {
          limit: buy ? q.b : q.a,
          ahead: buy ? q.bq : q.aq,
          at: t,
          buy,
          round: old ? 1 : 0,
        };
        continue;
      }
      if (!x.exit) {
        if (!x.qty) x.done = true;
        continue;
      }
    }
    const amount = x.exit ? x.qty : a.size;
    if ((buy ? q.aq : q.bq) + 1e-10 < amount) continue;
    fill(x, a.d, buy ? q.a : q.b, amount, t, false);
  }
}
export function result(
  a: Trial,
  fees: { t: number; rate: number; markPrice?: number }[] | null,
) {
  return a.lanes.map((x) => {
    const gross = (x.proceeds - x.value) * a.d;
    const fund = fees?.reduce(
      (v, f) =>
        v -
        x.fills.filter((p) => p.t < f.t).reduce((s, p) => s + p.qty, 0) *
          f.rate *
          Number(f.markPrice),
      0,
    );
    const funding = !x.filled
      ? 0
      : fund !== undefined && Number.isFinite(fund)
        ? fund
        : null;
    return {
      fills: x.fills,
      mode: x.mode,
      filled: x.filled / a.size,
      wait: x.wait,
      cancels: x.cancels,
      gross,
      fee: x.fees,
      slip: x.slip,
      saved: x.maker * 0.0003,
      adverse: x.adverse,
      reason: x.reason || "未成交",
      funding,
      net: funding === null ? null : gross - x.fees - x.slip + funding,
    };
  });
}
export function interrupt(a: Trial, t: number) {
  for (const x of a.lanes)
    if (x.order) {
      if (x.exit) a.exitInterrupted = true;
      cancel(x, t);
      if (!x.exit && !x.qty) x.done = true;
    }
  if (a.lanes.some((x) => !x.exit && !x.done && x.qty < a.size - 1e-10))
    a.interrupted = true;
}
