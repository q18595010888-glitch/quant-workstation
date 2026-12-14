import type { Candle, FundingPoint } from "../engine/types";
export const DAY = 86400000,
  HOUR = 3600000;
export const forwardNames = ["BTCUSDT", "ETHUSDT"];
type Position = {
  time: number;
  p: number;
  qty: number;
  side: number;
  signal: number;
};
type Exit = Position & {
  end: number;
  price: number;
  gross: number;
  fee: number;
  slip: number;
  funding: number | null;
  net: number | null;
  reason: string;
};
export function fresh(symbol: string, batch = 1) {
  return {
    symbol,
    batch,
    run: false,
    closing: false,
    day: 0,
    note: "等待启动",
    pos: null as Position | null,
    trades: [] as Exit[],
    last: 0,
    direction: 0,
    started: 0,
  };
}
export type Forward = ReturnType<typeof fresh>;
export function sealed(t: number) {
  return t >= Date.UTC(2027, 0, 1) && t < Date.UTC(2027, 1, 1);
}
export function signal(rows: Candle[], now: number) {
  const d = Math.floor(now / DAY) * DAY;
  const history = rows.filter((x) => x.t >= d - 14 * DAY && x.t < d);
  if (
    history.length !== 14 ||
    history.some(
      (x, i) =>
        sealed(x.t) ||
        x.t !== d - (14 - i) * DAY ||
        !(x.v > 0 && x.c > 0 && x.o > 0),
    )
  )
    throw Error("日线不完整");
  return Math.sign(history[13].c - history[0].o);
}
export function isDue(a: Forward, t: number) {
  const d = Math.floor(t / DAY) * DAY;
  return (
    a.closing ||
    (a.run && a.day < d && t >= d + HOUR && t < d + HOUR + 5 * 60000)
  );
}
export function settlement(pos: Position, end: number, points: FundingPoint[]) {
  // BTC and ETH study expects one settlement per UTC eight-hour boundary. Fail closed on gaps.
  const step = 8 * HOUR,
    first = (Math.floor(pos.time / step) + 1) * step;
  if (points.length !== Math.max(0, Math.floor((end - first) / step) + 1))
    return null;
  let value = 0;
  for (const [i, v] of points.entries()) {
    if (
      v.t <= pos.time ||
      v.t > end ||
      Math.abs(v.t - first - i * step) > 60000 ||
      !v.markPrice ||
      !Number.isFinite(v.rate)
    )
      return null;
    value -= pos.side * pos.qty * v.rate * v.markPrice;
  }
  return value;
}
export function applyQuote(
  a: Forward,
  t: number,
  d: number,
  bid: number,
  ask: number,
  available: number,
  fees: FundingPoint[],
  pause: boolean,
) {
  if (
    !isDue(a, t) ||
    sealed(t) ||
    !(bid > 0 && ask >= bid && Number.isFinite(ask))
  )
    throw Error("不在有效执行窗口");
  const side = a.closing ? 0 : d,
    day = Math.floor(t / DAY) * DAY;
  const pos = a.pos,
    change = pos?.side !== side,
    open = change && !!side && !pause;
  const p = side === 1 ? ask : bid,
    qty = 500 / p;
  if (change && available < (pos?.qty || 0) + (open ? qty : 0))
    throw Error("一档深度不足");
  if (pos && change) {
    const price = pos.side === 1 ? bid : ask;
    const gross = pos.side * (price - pos.p) * pos.qty,
      fee = (price + pos.p) * pos.qty * 0.0005,
      slip = (price + pos.p) * pos.qty * 0.0002;
    const funding = settlement(pos, t, fees);
    a.trades.push({
      ...pos,
      end: t,
      price,
      gross,
      fee,
      slip,
      funding,
      net: funding === null ? null : gross - fee - slip + funding,
      reason: a.closing ? "手动退出" : "方向改变",
    });
    a.pos = null;
  }
  if (open) a.pos = { time: t, p, qty, side, signal: day };
  a.direction = side;
  a.last = t;
  a.day = day;
  a.note = a.closing
    ? "已退出，停止跟踪"
    : pause
      ? "全局暂停新仓"
      : a.pos
        ? "方向已记录，按日检查"
        : "信号中性，观察";
  a.closing = false;
}
