import type { Quote, Row } from './core';
import { coins, key, venues, Flow } from './core';
import { Pulse, executablePulse, HOLD_MS } from '../engine/pulse';
import type { DraftOrder } from '../engine/types';

const quantile = (xs: number[], p = 0.5) =>
  xs.length ? xs.slice().sort((a, b) => a - b)[Math.ceil(xs.length * p) - 1] : null;
const fresh = (q: Quote) => q.calibrated && q.event > 0 && q.received >= q.event && q.received - q.event < 3000;
export function depthOf(q: Quote) {
  if (q.levels?.length !== 5) return;
  const bid = q.levels.reduce((n, [x]) => n + x, 0),
    ask = q.levels.reduce((n, [, x]) => n + x, 0);
  return { bid, ask, imbalance: (bid - ask) / (bid + ask) };
}
type Move = { venue: number; event: number; received: number; side: number };
class Pair {
  pending?: Move;
  matches: { arrival: number; event: number }[] = [];

  move(m: Move) {
    const prev = this.pending;
    if (prev) {
      const dt = m.received - prev.received;
      if (
        dt >= 0 &&
        dt <= 1000 &&
        prev.venue !== m.venue &&
        prev.side === m.side &&
        Math.abs(m.event - prev.event) <= 1000
      ) {
        const sign = m.venue === 0 ? 1 : -1;
        this.matches.push({ arrival: sign * dt, event: sign * (m.event - prev.event) });
        if (this.matches.length > 500) this.matches.shift();
        this.pending = undefined;
        return;
      }
    }
    this.pending = m;
  }
}
export class Monitor {
  samples = new Map<string, number[]>();
  previous = new Map<string, Quote>();
  pairs = new Map<string, Pair>();
  add(q: Quote) {
    const id = key(q.symbol, q.venue);
    const ages = this.samples.get(id) ?? [];
    ages.push(q.calibrated && q.event ? q.received - q.event : NaN);
    if (ages.length > 500) ages.shift();
    this.samples.set(id, ages);
    if (!coins.includes(q.symbol) || q.venue === 4) return;
    const prev = this.previous.get(id);
    if (!fresh(q)) {
      this.previous.delete(id);
      return;
    }
    this.previous.set(id, q);
    if (
      !prev ||
      q.event <= prev.event ||
      q.event - prev.event > 3000 ||
      q.received < prev.received ||
      q.received - prev.received > 3000
    )
      return;
    const side = Math.sign(q.bid + q.ask - (prev.bid + prev.ask));
    if (!side) return;
    for (const v of [1, 2, 3]) {
      if (q.venue !== 0 && q.venue !== v) continue;
      const k = key(q.symbol, v);
      const pair = this.pairs.get(k) ?? new Pair();
      this.pairs.set(k, pair);
      pair.move({ ...q, side });
    }
  }
  summary(symbols: string[]) {
    const latency = symbols.flatMap((symbol) =>
      venues.flatMap((name, v) => {
        const xs = this.samples.get(key(symbol, v));
        if (!xs) return [];
        const valid = xs.filter((x) => x >= 0);
        return [
          {
            symbol,
            name,
            n: valid.length,
            missing: xs.filter(Number.isNaN).length,
            negative: xs.filter((x) => x < 0).length,
            stale: valid.filter((x) => x >= 3000).length,
            p50: quantile(valid),
            p95: quantile(valid, 0.95),
            p99: quantile(valid, 0.99),
          },
        ];
      }),
    );
    const lead = coins.flatMap((symbol) =>
      [1, 2, 3].map((v) => {
        const pair = this.pairs.get(key(symbol, v)),
          m = pair?.matches ?? [];
        return {
          symbol,
          name: venues[v],
          n: m.length,
          arrival: quantile(m.map((x) => x.arrival)),
          event: quantile(m.map((x) => x.event)),
          wins: m.filter((x) => x.arrival > 0 && x.event > 0).length,
          loss: m.filter((x) => x.arrival < 0 && x.event < 0).length,
        };
      }),
    );
    return { latency, lead };
  }
}

// Research only. One notional unit, no connection to account or execution state.
class Scenario {
  pending?: DraftOrder;
  held?: { order: DraftOrder; price: number; at: number };
  signals = 0;
  fills = 0;
  closed = 0;
  gross = 0;
  net = 0;
  duration = 0;
  peak = 0;
  dd = 0;
  positive = 0;
  gaps = 0;
  constructor(
    readonly variant: string,
    readonly delay: number,
    readonly fee: number,
    readonly slip: number,
  ) {}
  reset() {
    if (this.held) this.gaps++;
    this.held = undefined;
    this.pending = undefined;
  }
  tick(q: Quote, signal?: DraftOrder) {
    const t = q.received;
    if (this.held) {
      const { order, price, at } = this.held;
      const side = order.side === 'long' ? 1 : -1,
        exit = side > 0 ? q.bid : q.ask;
      if (t - at < HOLD_MS && side * (exit - order.target) < 0 && side * (exit - order.stop) > 0) return;
      const ratio = exit / price;
      const gross = side * (ratio - 1) * 10000;
      const net = gross - (1 + ratio) * (this.fee + this.slip);
      this.gross += gross;
      this.net += net;
      this.duration += t - at;
      this.peak = Math.max(this.peak, this.net);
      this.dd = Math.max(this.dd, this.peak - this.net);
      this.closed++;
      if (net > 0) this.positive++;
      this.held = undefined;
      return;
    }
    const draft = this.pending;
    if (draft) {
      const elapsed = t - draft.signalAt!;
      if (elapsed >= 2000) this.pending = undefined;
      else if (elapsed > 0 && elapsed >= this.delay && q.event > draft.signalAt!) {
        this.pending = undefined;
        if (
          executablePulse(draft, { ...q, last: (q.bid + q.ask) / 2, now: q.event }, 2 * (this.fee + this.slip))
        ) {
          this.held = { order: draft, at: t, price: draft.side === 'long' ? q.ask : q.bid };
          this.fills++;
        }
        return;
      } else return;
    }
    if (signal) {
      this.signals++;
      this.pending = signal;
    }
  }
  result(symbol: string) {
    const n = this.closed;
    return {
      symbol,
      variant: this.variant,
      delay: this.delay,
      signals: this.signals,
      fills: this.fills,
      n,
      incomplete: this.gaps + Number(!!this.held),
      gross: n ? this.gross / n : null,
      net: n ? this.net / n : null,
      positive: n ? (100 * this.positive) / n : null,
      hold: n ? this.duration / n / 1000 : null,
      dd: n ? this.dd : null,
    };
  }
}
export function reserved(t: number) {
  return t >= Date.UTC(2026, 11, 31, 16) && t < Date.UTC(2027, 1, 1, 0);
}
export class Replay {
  rows = 0;
  excluded = 0;
  books = new Map<string, { pulse: Pulse; flow: Flow; last: number; cases: Scenario[] }>();
  constructor(
    readonly fee: number,
    readonly slip: number,
  ) {}
  add(r: Row) {
    if (reserved(r.received) || reserved(r.event)) {
      this.excluded++;
      return;
    }
    if ('bid' in r && r.venue !== 0) return;
    this.rows++;
    const b = this.books.get(r.symbol) ?? {
      pulse: new Pulse(),
      flow: new Flow(),
      last: 0,
      cases: ['盘口回归', '回归＋五档与资金流'].flatMap((name) =>
        [0, 500].map((delay) => new Scenario(name, delay, this.fee, this.slip)),
      ),
    };
    this.books.set(r.symbol, b);
    if (!('bid' in r)) {
      if (r.event <= r.received && r.received - r.event < 3000) b.flow.add(r);
      return;
    }
    if (!fresh(r) || r.received < b.last || r.received - b.last > 3000) {
      b.cases.forEach((c) => c.reset());
      b.pulse = new Pulse();
      b.flow = new Flow();
      b.last = 0;
      if (!fresh(r)) {
        this.excluded++;
        return;
      }
    }
    if (r.event <= b.pulse.last) return;
    b.last = r.received;
    const signal = b.pulse.sample(
      r.symbol,
      { ...r, now: r.event, last: (r.bid + r.ask) / 2 },
      r.received,
      2 * (this.fee + this.slip),
    );
    b.flow.prune(r.received);
    const f = signal ? b.flow.stats(r.received) : undefined,
      depth = depthOf(r);
    const side = signal?.side === 'long' ? 1 : -1;
    const confirmed =
      f &&
      depth &&
      depth.imbalance * side > 0 &&
      f.last <= r.received &&
      r.received - f.last < 3000 &&
      (f.buy - f.sell) * side > 0;
    b.cases.forEach((c, i) => c.tick(r, i < 2 || confirmed ? signal : undefined));
  }
  results() {
    return [...this.books]
      .flatMap(([symbol, b]) => b.cases.map((c) => c.result(symbol)))
      .sort((a, b) => (a.net === null ? Number(b.net !== null) : b.net === null ? -1 : b.net - a.net));
  }
}
export type Analysis = ReturnType<Monitor['summary']> & {
  rtt?: number;
  offset?: number;
  busy: boolean;
  error: string;
  board?: {
    workers: number;
    start: number;
    end: number;
    rows: number;
    excluded: number;
    fee: number;
    slip: number;
    results: ReturnType<Replay['results']>;
  };
};
