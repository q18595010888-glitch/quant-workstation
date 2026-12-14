import type { PaperAccount, SymbolSpec, DraftOrder } from '../engine/types';
import { Pulse, PULSE, executablePulse, validBook } from '../engine/pulse';
import { freshAccount, markToMarket, onQuotes, submitPaper, type MarketSnap } from '../engine/paper';

export const coins = ['BTCUSDT', 'ETHUSDT'];
export const venues = ['币安永续', '币安现货', 'OKX 现货', 'Bybit 现货', 'Coinbase USD'];
export type Quote = {
  calibrated?: boolean;
  book?: [number, number, number, number][];
  rules?: SymbolSpec;
  levels?: [number, number][]; // bid and ask notional per level, best first
  symbol: string;
  venue: number;
  bid: number;
  ask: number;
  bidQty: number;
  askQty: number;
  event: number;
  received: number;
};
export type Print = {
  symbol: string;
  event: number;
  received: number;
  id: number;
  price: number;
  amount: number;
  buy: boolean;
};
export type Row = Quote | Print;
export const key = (symbol: string, venue: number) => symbol + ':' + venue;
export function parseQuote(venue: number, msg: any, received: number): Quote | null {
  const d = msg?.data ?? msg;
  if (!d) return null;
  let symbol, b, a, event;
  if (venue === 0) {
    if (d.e !== 'depthUpdate' || d.st === 2) return null;
    symbol = d.s;
    b = d.b?.[0];
    a = d.a?.[0];
    event = d.E;
  } else if (venue === 1) {
    symbol = msg.stream?.split('@')[0].toUpperCase();
    b = d.bids?.[0];
    a = d.asks?.[0];
    event = d.E ?? 0;
  } else if (venue === 2) {
    symbol = msg.arg?.instId?.replace('-', '');
    b = d[0]?.bids?.[0];
    a = d[0]?.asks?.[0];
    event = d[0]?.ts;
  } else if (venue === 3) {
    symbol = d.s;
    b = d.b?.[0];
    a = d.a?.[0];
    event = msg.ts;
  } else {
    if (msg.type !== 'ticker') return null;
    symbol = msg.product_id?.replace('-USD', 'USDT');
    b = [msg.best_bid, msg.best_bid_size];
    a = [msg.best_ask, msg.best_ask_size];
    event = Date.parse(msg.time);
  }
  if (typeof symbol !== 'string' || (venue && !coins.includes(symbol)) || !b || !a) return null;
  const [bid, ask, bidQty, askQty] = [b[0], a[0], b[1], a[1]].map(Number);
  if (
    ![bid, ask, bidQty, askQty].every((x) => Number.isFinite(x) && x > 0) ||
    bid >= ask ||
    !Number.isSafeInteger(+event)
  )
    return null;
  const quote: Quote = { symbol, venue, bid, ask, bidQty, askQty, event: +event, received };
  if (venue === 0 && d.b.length >= 5 && d.a.length >= 5) {
    const levels: [number, number][] = [];
    let lastBid = Infinity,
      lastAsk = 0;
    for (let i = 0; i < 5; i++) {
      const bp = Number(d.b[i]?.[0]),
        ap = Number(d.a[i]?.[0]);
      const left = bp * Number(d.b[i]?.[1]),
        right = ap * Number(d.a[i]?.[1]);
      if (!(bp > 0 && bp < lastBid && ap > lastAsk && left > 0 && right > 0 && Number.isFinite(left + right)))
        return quote;
      levels.push([left, right]);
      lastBid = bp;
      lastAsk = ap;
    }
    quote.levels = levels;
    quote.book = levels.map((_, i) => [
      Number(d.b[i][0]),
      Number(d.b[i][1]),
      Number(d.a[i][0]),
      Number(d.a[i][1]),
    ]);
  }
  return quote;
}
export function parseTrade(msg: any, received: number): Print | null {
  const d = msg?.data ?? msg;
  if (
    d?.e !== 'aggTrade' ||
    d.st === 2 ||
    typeof d.m !== 'boolean' ||
    typeof d.s !== 'string' ||
    !Number.isSafeInteger(d.a) ||
    !Number.isSafeInteger(d.T) ||
    !(+d.p > 0 && +d.q > 0 && Number.isFinite(+d.p * +d.q))
  )
    return null;
  return { symbol: d.s, event: d.T, received, id: d.a, price: +d.p, amount: +d.q, buy: !d.m };
}

export class Flow {
  rows: Print[] = [];
  cvd = 0;
  lastId = -1;
  gaps = 0;
  add(t: Print) {
    if (t.id <= this.lastId) return false;
    if (this.lastId >= 0 && t.id > this.lastId + 1) {
      this.gaps++;
      this.rows = [];
    }
    this.lastId = t.id;
    this.rows.push(t);
    this.cvd += (t.buy ? 1 : -1) * t.amount;
    return true;
  }
  prune(now: number) {
    while (this.rows.length && this.rows[0].event < now - 60_000) this.rows.shift();
  }
  stats(now: number) {
    this.prune(now);
    let buy = 0,
      sell = 0,
      largest = 0,
      count = 0;
    for (const r of this.rows) {
      if (r.event > now || r.received > now) continue;
      const value = r.price * r.amount;
      if (r.buy) buy += value;
      else sell += value;
      largest = Math.max(largest, value);
      count++;
    }
    return { buy, sell, largest, count, cvd: this.cvd, gaps: this.gaps, last: this.rows.at(-1)?.event ?? 0 };
  }
}
export function age(q: Quote, now: number) {
  return now - (q.event || q.received);
}
export function basis(base: Quote | undefined, other: Quote | undefined, now: number) {
  if (
    !base ||
    !other ||
    base.symbol !== other.symbol ||
    other.venue === 4 ||
    [base, other].some(
      (q) => age(q, now) < 0 || age(q, now) >= 3000 || q.received > now || now - q.received >= 3000,
    ) ||
    Math.abs((base.event || base.received) - (other.event || other.received)) > 1000
  )
    return null;
  return { buy: (other.bid / base.ask - 1) * 10000, sell: (base.bid / other.ask - 1) * 10000 };
}
export type Limits = {
  pauseNew: boolean;
  leverageMin: number;
  leverageMax: number;
  maxMargin: number;
  takerFeeBps: number;
  slippageBps: number;
};
export class Trial {
  account: PaperAccount;
  run = false;
  pending = new Map<string, DraftOrder>();
  note = '观察中';
  constructor(
    readonly filtered: boolean,
    saved?: PaperAccount,
  ) {
    this.account = saved ?? freshAccount();
  }
  switch(on: boolean) {
    this.run = on;
    this.pending.clear();
    this.note = on ? '等待信号' : '停止新开仓';
  }
  step(
    spec: SymbolSpec,
    snap: MarketSnap,
    now: number,
    signal: DraftOrder | undefined,
    flow: Flow | undefined,
    cfg: Limits,
    marks: Map<string, MarketSnap>,
    eligible: boolean,
  ) {
    if (!validBook(snap, now)) return;
    const s = spec.symbol;
    const fee = cfg.takerFeeBps / 10000;
    const slip = cfg.slippageBps / 10000;
    const held = this.account.positions.some((p) => p.symbol === s);
    if (held) {
      const effect = onQuotes(this.account, { [s]: snap }, { [s]: spec }, slip, true, () => null, {
        takerFee: fee,
      });
      this.account = effect.account;
      if (effect.logs.length) this.note = s + ' · ' + this.account.trades[0]?.exitReason;
      return;
    }
    const draft = this.pending.get(s);
    if (!eligible || !this.run || cfg.pauseNew) {
      this.pending.delete(s);
      return;
    }
    if (draft && now - (draft.signalAt ?? 0) >= 2000) this.pending.delete(s);
    else if (draft && snap.now > (draft.signalAt ?? 0)) {
      this.pending.delete(s);
      if (!executablePulse(draft, snap, 2 * (cfg.takerFeeBps + cfg.slippageBps))) {
        this.note = '偏离已收窄';
        return;
      }
      if (this.account.positions.some((p) => !marks.has(p.symbol) || !validBook(marks.get(p.symbol)!, now))) {
        this.note = '其他持仓报价过期';
        return;
      }
      const effect = submitPaper(this.account, draft, {
        ...cfg,
        spec,
        snap: { ...snap, now },
        corr: () => 1,
        slippage: slip,
        takerFee: fee,
        equity: markToMarket(this.account, (p) => marks.get(p.symbol)?.last ?? p.entry),
      });
      this.account = effect.account;
      this.note = s + ' · ' + effect.message;
      return;
    }
    if (!signal || signal.strategyId !== PULSE) return;
    if (this.filtered) {
      const f = flow?.stats(now);
      if (
        !f ||
        now < f.last ||
        now - f.last >= 3000 ||
        (signal.side === 'long' ? f.buy <= f.sell : f.sell <= f.buy)
      ) {
        this.note = s + ' · 主动成交未确认';
        return;
      }
    }
    this.pending.set(s, signal);
    this.note = s + ' · 等待下一笔报价';
  }
}
export function sample(pulse: Pulse, q: Quote, now: number, cfg: Limits) {
  const snap: MarketSnap = {
    last: (q.bid + q.ask) / 2,
    bid: q.bid,
    ask: q.ask,
    bidQty: q.bidQty,
    askQty: q.askQty,
    now: q.event,
  };
  const signal = pulse.sample(q.symbol, snap, now, 2 * (cfg.takerFeeBps + cfg.slippageBps));
  return { snap, signal };
}
