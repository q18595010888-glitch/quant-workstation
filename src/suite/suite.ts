import { Detector, rules, horizons, day, type Idea } from './rules';
import {
  create,
  processQuote,
  propose,
  pause,
  makerTrade,
  audit,
  unfilled,
  breakdown,
  equity,
  settings,

  type Account,
  type Config,
  type Deal,
} from './account';
import type { Quote, Row } from '../research/core';
import type { SymbolSpec } from '../engine/types';
import { reserved } from '../research/analysis';
export type Track = Idea & {
  values: (number | null)[];
  best: number;
  worst: number;
  cost: number;
  gap: boolean;
  rev: number;
};
export type State = {
  accounts: Account[];
  tracks: Track[];
  cap: number;
  history: string[];
  lastDay: string;
  reports: string[];
  reviews: string[];
  archived: number;
};
export function initial(): State {
  return {
    accounts: rules.map(() => create()),
    tracks: [],
    cap: 5,
    history: [],
    reports: [],
    lastDay: '',
    reviews: [],
    archived: 0,
  };
}
export type Command = {
  op: 'start' | 'pause' | 'reset' | 'save' | 'cap' | 'flatten' | 'approve' | 'review';
  index: number;
  config?: Config; revision?:number;
  cap?: number;
};
export function stats(deals: Deal[]) {
  let net = 0,
    peak = 0,
    dd = 0,
    gains = 0,
    loss = 0,
    streak = 0,
    max = 0,
    fees = 0,
    fund = 0,
    slip = 0,
    gross = 0,
    held = 0,
    maker = 0,
    wins = 0,
    bp = 0;
  const curve: number[] = [0];
  for (const p of deals) {
    net += p.net;
    peak = Math.max(peak, net);
    dd = Math.max(dd, peak - net);
    fees += p.fee;
    fund += p.fund;
    slip += p.slippage;
    gross += p.gross;
    held += (p.closed - p.opened) / 1000;
    bp += p.bp;
    if (p.i === 8) maker++;
    if (p.net > 0) {
      wins++;
      gains += p.net;
      streak = 0;
    } else if (p.net < 0) {
      loss -= p.net;
      max = Math.max(max, ++streak);
    } else streak = 0;
    curve.push(net);
  }
  const n = deals.length;
  const costs = deals.map(breakdown);
  const mean = (key: keyof ReturnType<typeof breakdown>) =>
    n ? costs.reduce((sum, row) => sum + row[key], 0) / n : null;
  return {
    n,
    net,
    dd,
    fees,
    fund,
    slip,
    gross,
    held: n ? held / n : null,
    平均毛收益bp: mean('毛收益bp'),
    平均扣手续费后bp: mean('扣手续费后bp'),
    平均再扣滑点后bp: mean('再扣滑点后bp'),
    平均计入资金费后bp: mean('计入资金费后bp'),
    bp: n ? bp / n : null,
    win: n ? (100 * wins) / n : null,
    maker: n ? (100 * maker) / n : null,
    pf: loss ? gains / loss : null,
    ratio: loss && wins ? gains / wins / (loss / deals.filter((x) => x.net < 0).length) : null,
    max,
    curve,
  };
}
export function review(deals: Deal[]) {
  const s = stats(deals);
  if (!s.n) return '暂无已完成成交，保持观察。';
  const why =
    s.gross >= 0 && s.net < 0
      ? '费用或资金费抵消了毛收益，优先测试降低换手。'
      : s.gross < 0
        ? '毛收益为负，优先检查触发方向和市场状态。'
        : '按交易时段拆分，检查结果是否集中。';
  return s.n + ' 笔退出，净额 ' + s.net.toFixed(3) + ' U，最大回撤 ' + s.dd.toFixed(3) + ' U。' + why;
}
export class Suite {
  detectors = new Map<string, Detector>();
  marks = new Map<string, Quote>();
  active = new Map<string, Track[]>();
  archive: unknown[] = [];
  lastFrame = new Map<string, number>();
  message = '';
  fundingStatus = '待核对';
  strength = 1;
  lastDelay = 0;
  constructor(
    public state = initial(),
    readonly test = false,
  ) {
    for (const a of state.accounts) {
      if (!a.config.margin && !a.sent && !a.positions.length && !a.deals.length)
        a.config.margin = Math.min(settings().margin, a.config.capital);
      this.bind(a);
      pause(a, '观察中');
    }
    for (const x of state.tracks) if (x.values.length < horizons.length) this.pending(x);
  }
  bind(a: Account) {
    if (!this.test) {
      const i = this.state.accounts.indexOf(a);
      audit.set(a, (e) => this.archive.push({ ...e, i, rev: a.revision }));
    }
  }
  pending(x: Track) {
    const arr = this.active.get(x.symbol) ?? [];
    arr.push(x);
    this.active.set(x.symbol, arr);
  }
  invalidate() {
    this.detectors.clear();
    this.marks.clear();
    for (const a of this.state.accounts) {
      for (const o of a.orders) unfilled(a, o, '重连重新采样');
      a.cancelled += a.orders.length;
      a.orders = [];
    }
  }
  cancelFlow(symbol: string) {
    for (const a of this.state.accounts) {
      const count = a.orders.length;
      for (const o of a.orders) if (o.symbol === symbol && o.i === 8) unfilled(a, o, '成交流缺口');
      a.orders = a.orders.filter((o) => o.symbol !== symbol || o.i !== 8);
      a.cancelled += count - a.orders.length;
    }
  }
  command(c: Command, blocked: string) {
    const a = this.state.accounts[c.index],
      s = this.state;
    if (c.op === 'cap' && Number.isFinite(c.cap) && c.cap! >= 1 && c.cap! <= 500) {
      s.cap = c.cap!;
      return '容量设置已更新';
    }
    if (!a || c.index >= 9) return '未接入底层行情';
    if(c.revision!==undefined && c.revision!==a.revision)return '批次已变化，请刷新后再操作';
    if (c.op === 'pause') {
      pause(a, '手动暂停');
      return '已暂停并撤销待入场委托';
    }
    if (c.op === 'flatten') {
      pause(a, '等待逐步退出');
      for (const p of a.positions) {
        p.exitAfter = Date.now() + a.config.delay;
        p.reason = '人工退出';
      }
      return '已暂停，等待合格盘口退出';
    }
    if (c.op === 'approve') {
      s.reviews[c.index] = '人工已复核 ' + day(Date.now());
      return '已记录复核，不改变运行开关';
    }
    if (c.op === 'review') {
      s.reviews[c.index] = '待复核';
      return '已标为待复核';
    }
    if (c.op === 'start') {
      if (blocked) return blocked;
      if (reserved(Date.now())) return '保留期暂停';
      if (a.liquidation) return '该批次已触发维持保证金保护';
      const preset=settings(); if((Object.keys(preset) as (keyof Config)[]).some(k=>a.config[k]!==preset[k]))return '旧配置请先一键重置';
      a.run = true;
      a.note = '等待下一次信号';
      a.start ||= Date.now();
      return '已启动独立模拟';
    }
    if(c.op!=='reset')return '仅支持内置方案';
    if(a.positions.length||a.orders.length)return '仍有持仓或委托，不能重置';
    this.archive.push({kind:'reset',index:c.index,account:structuredClone(a),review:s.reviews[c.index]||'',at:Date.now()})
    const next=create(settings(),a.revision+1)
    s.accounts[c.index]=next
    this.bind(next)
    s.reviews[c.index]=''
    return '已归档批次 '+a.revision+' · 新批次 '+next.revision+' 等待启动'
  }
  updateTracks(q: Quote) {
    const t = q.received,
      last = this.lastFrame.get(q.symbol) ?? 0;
    if (t - last < 950) return;
    this.lastFrame.set(q.symbol, t);
    const rows = this.active.get(q.symbol);
    if (!rows?.length) return;
    this.active.set(
      q.symbol,
      rows.filter((x) => {
        const dt = t - x.t;
        if (dt < 0) return true;
        if (last && t - last > 3000) x.gap = true;
        const v = x.s * ((q.ask + q.bid) / (2 * x.m) - 1) * 10000;
        if (dt <= 1800000) {
          x.best = Math.max(x.best, v);
          x.worst = Math.min(x.worst, v);
        }
        while (x.values.length < horizons.length && dt >= horizons[x.values.length] * 1000) {
          x.values.push(dt - horizons[x.values.length] * 1000 < 2000 ? v : null);
        }
        if (x.values.length < horizons.length) return true;
        this.archive.push({ kind: 'signal', ...x });
        return false;
      }),
    );
  }
  accept(r: Row, spec: SymbolSpec | undefined, allowed: boolean, delay = 0) {
    if ('bid' in r && r.venue !== 0) return;
    if (reserved(r.received) || reserved(r.event)) return;
    const detector = this.detectors.get(r.symbol) ?? new Detector();
    this.detectors.set(r.symbol, detector);
    const accounts = this.state.accounts;
    if (!('bid' in r)) {
      const gaps = detector.gaps;
      const before = detector.lastId;
      detector.print(r);
      if (before === detector.lastId) return;
      if (gaps !== detector.gaps) this.cancelFlow(r.symbol);
      const last = this.marks.get(r.symbol);
      if (allowed && spec && last && r.received >= last.received && r.received - last.event < 3000)
        makerTrade(accounts[8], r, spec);
      return;
    }
    const q = r,
      t = q.received,
      prev = this.marks.get(q.symbol);
    if (!q.calibrated || q.event > t || t - q.event >= 3000 || (prev && q.event <= prev.event)) return;
    if (prev && t - prev.received >= 3000)
      for (const a of accounts) {
        const count = a.orders.length;
        for (const o of a.orders) if (o.symbol === q.symbol) unfilled(a, o, '盘口中断');
        a.orders = a.orders.filter((o) => o.symbol !== q.symbol);
        a.cancelled += count - a.orders.length;
      }
    this.marks.set(q.symbol, q);
    this.lastDelay = Math.round(delay);
    if (!this.test) this.updateTracks(q);
    if (spec)
      for (const a of accounts)
        if (a.positions.length || a.orders.length) processQuote(a, q, spec, this.marks, allowed);
    const ideas = detector.tick(q, accounts[8].config.maker, this.strength);
    for (const x of ideas) {
      const a = accounts[x.i],
        c = a.config;
      if (!this.test) {
        const track: Track = {
          ...x,
          rev: a.revision,
          values: [],
          best: 0,
          worst: 0,
          gap: false,
          cost: x.i === 8 ? c.slip + c.maker + c.taker : ((q.ask - q.bid) / x.m) * 10000 + 2 * (c.slip + c.taker),
        };
        this.state.tracks.push(track);
        this.pending(track);
      }
      if (allowed && spec && !reserved(t + (c.hold + 10) * 1000 + c.delay * 2 + c.cancel))
        propose(a, x, q, spec, this.marks, delay);
      else a.signals++;
    }
  }
  roll(t: number) {
    const s = this.state;
    const today = day(t);
    if (s.lastDay && s.lastDay !== today) {
      const lines = s.accounts
        .slice(0, 9)
        .map((a, i) => rules[i][0] + ' · ' + review(a.deals.filter((p) => day(p.closed) === s.lastDay)));
      s.reports.unshift(s.lastDay + ' 北京时间\n' + lines.join('\n'));
      s.reports = s.reports.slice(0, 90);
      this.archive.push({ kind: 'daily', report: s.reports[0] });
    }
    s.lastDay = today;
    for (const [symbol, rows] of this.active) {
      this.active.set(
        symbol,
        rows.filter((x) => {
          if (t - x.t < 1802000) return true;
          x.gap = true;
          while (x.values.length < horizons.length) x.values.push(null);
          this.archive.push({ kind: 'signal', ...x });
          return false;
        }),
      );
    }
    if (s.tracks.length > 500)
      s.tracks = s.tracks.filter((x, i) => x.values.length < horizons.length || i >= s.tracks.length - 500);
    for (const a of s.accounts) {
      const cut = a.deals.findIndex((p) => p.closed >= t - 7 * 86400000);
      const n = Math.min(Math.max(0, a.deals.length - 500), cut < 0 ? a.deals.length : cut);
      if (n > 0) this.archive.push({ kind: 'olderDeals', revision: a.revision, deals: a.deals.splice(0, n) });
    }
  }
  summary() {
    const s = this.state;
    return {
      ...s,
      tracks: s.tracks.slice(-500),
      accounts: s.accounts.map((a) => ({ ...a, deals: a.deals.slice(-500), ...equity(a, this.marks) })),
      market: [...this.detectors].map(([symbol, d]) => ({
        symbol,
        state: d.state,
        period: d.period,
        gaps: d.gaps,
        frames: d.frames.length,
      })),
      message: this.message,
      fundingStatus: this.fundingStatus,
      lastDelay: this.lastDelay,
    };
  }
}
export type Summary = ReturnType<Suite['summary']>;
export function experiment(delay: number, strength: number, fee: number, slip: number) {
  const suite = new Suite(initial(), true);
  suite.strength = strength;
  for (const a of suite.state.accounts.slice(0, 9)) {
    a.config = { ...settings(), margin: 100, delay, taker: fee, slip };
    a.run = true;
  }
  return suite;
}
