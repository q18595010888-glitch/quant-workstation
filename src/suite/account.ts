import type { SymbolSpec, FundingPoint } from '../engine/types';
import type { Quote, Print } from '../research/core';
import { day, type Idea } from './rules';
export const settings = () => ({
  capital: 10000,
  margin: 500,
  minLev: 1,
  maxLev: 1,
  maker: 2,
  taker: 5,
  slip: 2,
  delay: 250,
  cancel: 250,
  stop: 0,
  daily: 0,
  hold: 60,
});
export type Config = ReturnType<typeof settings>;
export function valid(c: Config) {
  return (
    Object.keys(settings()).every((k) => Number.isFinite(c[k as keyof Config]) && c[k as keyof Config] >= 0) &&
    c.capital > 0 &&
    c.margin <= c.capital &&
    c.minLev >= 1 &&
    c.minLev <= c.maxLev &&
    c.maxLev <= 150 &&
    Number.isInteger(c.minLev) &&
    Number.isInteger(c.maxLev) &&
    c.hold >= 1 &&
    c.hold <= 1800 &&
    Math.max(c.taker, c.maker, c.slip) < 1000 &&
    Math.max(c.delay, c.cancel) <= 30000
  );
}
export type Pending = Idea & {
  price: number;
  ahead: number;
  want: number;
  active: number;
  expires: number;
  live: boolean;
  lev: number;
};
export type Position = Idea & {
  entry: number;
  entryRef?: number;
  opened: number;
  qty: number;
  fee: number;
  slippage: number;
  lev: number;
  fund: number;
  paid: number[];
  exitAfter: number;
  reason: string;
};
export type Deal = Position & {
  exitRef?: number;
  exit: number;
  closed: number;
  gross: number;
  net: number;
  bp: number;
};
export type Account = {
  config: Config;
  run: boolean;
  note: string;
  balance: number;
  orders: Pending[];
  positions: Position[];
  deals: Deal[];
  fills: number;
  sent: number;
  rejected: number;
  revision: number;
  start: number;
  signals: number;
  lossDay: string;
  realized: number;
  cancelled: number;
  liquidation: boolean;
};
export const create = (config = settings(), revision = 1): Account => ({
  config,
  revision,
  run: false,
  note: '仅观察',
  balance: config.capital,
  orders: [],
  positions: [],
  deals: [],
  fills: 0,
  sent: 0,
  rejected: 0,
  start: 0,
  signals: 0,
  lossDay: '',
  realized: 0,
  cancelled: 0,
  liquidation: false,
});
export const floorQty = (qty: number, step: number) => Number((Math.floor(qty / step + 1e-9) * step).toFixed(12));
export function sweep(q: Quote, side: number, qty: number, slip: number, step: number) {
  const levels = q.book ?? [[q.bid, q.bidQty, q.ask, q.askQty]];
  let size = 0,
    value = 0;
  for (const r of levels) {
    const price = side > 0 ? r[2] : r[0],
      amount = side > 0 ? r[3] : r[1];
    const take = Math.min(qty - size, amount);
    size += take;
    value += price * take;
    if (size >= qty - 1e-12) break;
  }
  if (size <= 0) return;
  const filled = floorQty(size, step);
  if (!filled) return;
  const price = (value / size) * (1 + (side * slip) / 10000);
  return { qty: filled, price, slippage: filled * Math.abs(price - (side > 0 ? q.ask : q.bid)) };
}
const same = (p: Idea, b: Idea) => p.symbol === b.symbol && p.s === b.s;
export function equity(a: Account, marks: Map<string, Quote>) {
  let equity = a.balance,
    used = 0,
    gross = 0;
  for (const p of a.positions) {
    const q = marks.get(p.symbol);
    const price = q ? (p.s > 0 ? q.bid : q.ask) : p.entry;
    equity += p.s * (price - p.entry) * p.qty;
    used += (p.qty * p.entry) / p.lev;
    gross += p.qty * price;
  }
  for (const p of a.orders) used += (p.want * p.price) / p.lev;
  return { equity, used, gross };
}
export const audit = new WeakMap<Account, (event: object) => void>();
export function unfilled(a: Account, o: Pending, reason: string, qty = o.want) {
  audit.get(a)?.({
    kind: 'unfilled',
    at: Date.now(),
    symbol: o.symbol,
    side: o.s,
    t: o.t,
    qty,
    price: o.price,
    reason,
  });
}
export function pause(a: Account, note: string) {
  if (a.run) audit.get(a)?.({ kind: 'risk', at: Date.now(), reason: note });
  a.run = false;
  a.note = note;
  for (const o of a.orders) unfilled(a, o, note);
  a.cancelled += a.orders.length;
  a.orders = [];
}
export function propose(
  a: Account,
  x: Idea,
  q: Quote,
  spec: SymbolSpec,
  marks: Map<string, Quote>,
  delay: number,
) {
  a.signals++;
  if (!a.run || a.liquidation || !a.config.margin) return;
  if ([...a.positions, ...a.orders].some((p) => same(p, x))) return;
  const c = a.config;
  const reject = (reason: string) => {
    audit.get(a)?.({ kind: 'unfilled', at: x.t, symbol: x.symbol, side: x.s, t: x.t, qty: 0, reason });
    a.rejected++;
    a.note = reason;
  };
  if (
    a.positions.some((p) => {
      const book = marks.get(p.symbol);
      return !book || x.t - book.event >= 3000 || book.event > x.t;
    })
  )
    return reject('其他持仓盘口过期');
  const lev = Math.min(c.maxLev, spec.maxLeverage);
  if (lev < c.minLev) return reject('杠杆范围超限');
  const price = x.i === 8 ? (x.s > 0 ? q.bid : q.ask) : x.s > 0 ? q.ask : q.bid;
  const { equity: cash, used } = equity(a, marks);
  let size =
    (Math.min(c.margin, Math.max(0, cash - used)) * lev) /
    (1 + (lev * Math.max(c.maker, c.taker) + c.slip + 2) / 10000) /
    price;
  if (c.stop) size = Math.min(size, c.stop / (2 * x.scale + (price * 2 * (c.slip + c.taker)) / 10000));
  const qty = floorQty(size, spec.stepSize);
  if (qty < spec.minQty || qty * price < spec.minNotional) return reject('可用保证金或最小数量不足');
  const active = x.t + Math.max(delay, c.delay);
  a.orders.push({
    ...x,
    price,
    lev,
    want: qty,
    ahead: 0,
    active,
    expires: active + (x.i === 8 ? 5000 + c.cancel : 2000),
    live: false,
  });
  a.sent++;
  a.note = '等待新盘口';
}
function fill(a: Account, o: Pending, price: number, qty: number, t: number, slippage: number) {
  const fee = (price * qty * (o.i === 8 ? a.config.maker : a.config.taker)) / 10000;
  a.balance -= fee;
  const p: Position = {
    ...o,
    entry: price,
    entryRef: price - (o.s * slippage) / qty,
    qty,
    fee,
    slippage,
    opened: t,
    fund: 0,
    paid: [],
    exitAfter: 0,
    reason: '',
  };
  a.positions.push(p);
  a.orders = a.orders.filter((x) => x !== o);
  if (qty < o.want) unfilled(a, o, '部分成交撤余量', o.want - qty);
  a.fills++;
  a.note = qty < o.want ? '部分成交，撤余量' : '已模拟成交';
}
export function makerTrade(a: Account, p: Print, spec: SymbolSpec) {
  for (const o of a.orders.slice()) {
    if (
      !o.live ||
      o.symbol !== p.symbol ||
      p.event <= o.active ||
      p.received >= o.expires ||
      p.event > p.received ||
      p.received - p.event >= 3000 ||
      (o.s > 0 ? p.buy || p.price > o.price : !p.buy || p.price < o.price)
    )
      continue;
    o.ahead -= p.amount;
    const qty = floorQty(Math.min(o.want, -o.ahead), spec.stepSize);
    if (qty > 0) fill(a, o, o.price, qty, p.received, 0);
  }
}
function bookPnl(a: Account, at: number, amount: number) {
  if (a.lossDay !== day(at)) {
    a.realized = 0;
    a.lossDay = day(at);
  }
  a.realized += amount;
  if (a.config.daily && a.realized <= -a.config.daily) pause(a, '当日已实现亏损达到限制');
}
export function processQuote(a: Account, q: Quote, spec: SymbolSpec, marks: Map<string, Quote>, allow: boolean) {
  const t = q.received,
    c = a.config;
  const risk = equity(a, marks);
  if (risk.gross > 0 && risk.equity <= risk.gross * 0.005) {
    a.liquidation = true;
    pause(a, '估算维持保证金不足');
  }
  if (c.daily && a.lossDay === day(t) && a.realized <= -c.daily) pause(a, '当日已实现亏损达到限制');
  for (const p of a.positions.slice()) {
    if (p.symbol !== q.symbol || t <= p.opened) continue;
    const move = ((p.s > 0 ? q.bid : q.ask) - p.entry) * p.s;
    if (!p.exitAfter) {
      const why = a.liquidation
        ? '强平风险估算'
        : move * p.qty <= -c.stop && c.stop
          ? '金额止损'
          : move <= -2 * p.scale
            ? '波动止损'
            : move >= 2 * p.scale
              ? '波动止盈'
              : t - p.opened >= c.hold * 1000
                ? '时间退出'
                : '';
      if (!why) continue;
      p.reason = why;
      p.exitAfter = t + c.delay;
      continue;
    }
    if (t < p.exitAfter || q.event < p.exitAfter) continue;
    const f = sweep(q, -p.s, p.qty, c.slip, spec.stepSize);
    if (!f) continue;
    const ratio = Math.min(1, f.qty / p.qty),
      gross = (f.price - p.entry) * p.s * f.qty;
    const exitFee = (f.price * f.qty * c.taker) / 10000,
      fee = p.fee * ratio + exitFee,
      fund = p.fund * ratio;
    const net = gross - fee + fund;
    a.deals.push({
      ...p,
      paid: [...p.paid],
      qty: f.qty,
      fee,
      slippage: p.slippage * ratio + f.slippage,
      fund,
      exit: f.price,
      exitRef: p.s > 0 ? q.bid : q.ask,
      closed: t,
      gross,
      net,
      bp: (net / (p.entry * f.qty)) * 10000,
    });
    a.balance += gross - exitFee;
    bookPnl(a, t, net);
    p.qty -= f.qty;
    p.fee *= 1 - ratio;
    p.slippage *= 1 - ratio;
    p.fund *= 1 - ratio;
    if (p.qty < spec.stepSize / 2) a.positions = a.positions.filter((x) => x !== p);
    a.note = p.reason;
  }
  for (const o of a.orders.slice()) {
    if (o.symbol !== q.symbol) continue;
    const cancel = (reason = '深度或保证金不足') => {
      unfilled(a, o, reason);
      a.orders = a.orders.filter((x) => x !== o);
      a.cancelled++;
    };
    if (!allow || !a.run || t >= o.expires) {
      cancel(t >= o.expires ? '等待超时' : '新仓限制');
      continue;
    }
    if (t <= o.t || q.event <= o.t || q.event < o.active || o.live) continue;
    if (o.i === 8) {
      if (o.price !== (o.s > 0 ? q.bid : q.ask)) {
        cancel('挂单档位变化');
        continue;
      }
      o.ahead = o.s > 0 ? q.bidQty : q.askQty;
      o.live = true;
      o.active = t;
      a.note = '排队中';
      continue;
    }
    const f = sweep(q, o.s, o.want, c.slip, spec.stepSize);
    if (!f || f.qty < spec.minQty || f.qty * f.price < spec.minNotional || (f.qty * f.price) / o.lev > c.margin) {
      cancel();
      continue;
    }
    const funds = equity(a, marks);
    const available = funds.equity - funds.used + (o.want * o.price) / o.lev;
    if (f.qty * f.price * (1 / o.lev + c.taker / 10000) > available) {
      cancel();
      a.note = '成交时可用保证金不足';
      continue;
    }
    fill(a, o, f.price, f.qty, t, f.slippage);
  }
}
export function funding(a: Account, symbol: string, points: FundingPoint[]) {
  for (const f of points) {
    if (!f.markPrice) continue;
    for (const p of [...a.positions, ...a.deals] as (Position | Deal)[]) {
      if (p.symbol !== symbol || p.opened >= f.t || ('closed' in p && p.closed < f.t) || p.paid.includes(f.t))
        continue;
      p.paid.push(f.t);
      const amount = -p.s * f.rate * f.markPrice * p.qty;
      audit.get(a)?.({
        kind: 'payment',
        at: Date.now(),
        symbol,
        side: p.s,
        t: f.t,
        rate: f.rate,
        mark: f.markPrice,
        qty: p.qty,
        amount,
        opened: p.opened,
      });
      p.fund += amount;
      a.balance += amount;
      if ('closed' in p) {
        p.net += amount;
        p.bp = (p.net / (p.entry * p.qty)) * 10000;
        if (day(p.closed) === a.lossDay) a.realized += amount;
      }
    }
  }
}

export const localTime = (time: number) => new Date(time + 28800000).toISOString().slice(0, -1).replace('T', ' ');
export function breakdown(p: Deal) {
  const factor = 10000 / (p.entry * p.qty);
  return {
    毛收益bp: (p.gross + p.slippage) * factor,
    扣手续费后bp: (p.gross + p.slippage - p.fee) * factor,
    再扣滑点后bp: (p.gross - p.fee) * factor,
    计入资金费后bp: p.net * factor,
  };
}
export function exportDeal(p: Deal, revision: number, status: string) {
  return {
    策略: 'S' + String(p.i + 1).padStart(2, '0'),
    版本: p.v,
    批次: revision,
    合约: p.symbol,
    方向: p.s > 0 ? '多' : '空',
    时段: p.period,
    状态: p.state,
    信号时间北京: localTime(p.t),
    入场时间北京: localTime(p.opened),
    退出时间北京: localTime(p.closed),
    入场参考价: p.entryRef,
    退出参考价: p.exitRef,
    入场模拟价: p.entry,
    退出模拟价: p.exit,
    退出原因: p.reason,
    数量: p.qty,
    入场方式: p.i === 8 ? '挂单' : '吃单',
    退出方式: '吃单',
    手续费U: p.fee,
    滑点与冲击U: p.slippage,
    资金费U: p.fund,
    模拟净额U: p.net,
    ...breakdown(p),
    核对状态: status,
  };
}
