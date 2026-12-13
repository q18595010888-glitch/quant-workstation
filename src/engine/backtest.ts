import { TAKER_FEE, TF_MS } from './format';
import { evaluateRisk, orderSize } from './risk';
import { withParams, type Strategy } from './strategies';
import type { Candle, ClosedTrade, EquityPoint, FundingPoint, Side, SymbolSpec, Timeframe } from './types';

export interface BacktestOptions {
  symbols?: string[];
  specs?: Record<string, SymbolSpec>;
  funding?: Record<string, FundingPoint[]>;
  fee?: number;
  slippage?: number;
  starting?: number;
  warmup?: number;
  flatten?: boolean;
}

export interface BacktestResult {
  strategyId: string;
  trades: ClosedTrade[];
  equity: EquityPoint[];
  drawdown: number[];
  buyHold: number[];
  signals: { t: number; symbol: string; side: Side }[];
  stats: {
    netReturn: number;
    maxDrawdown: number;
    trades: number;
    winRate: number;
    payoff: number;
    finalEquity: number;
  };
  window: { start: number; end: number };
}

export interface CheckItem {
  name: string;
  status: '通过' | '未通过' | '部分' | '待复核';
  detail: string;
}

interface Pos {
  symbol: string;
  side: Side;
  qty: number;
  entry: number;
  rawEntry: number;
  stop: number;
  target: number;
  margin: number;
  plannedLoss: number;
  openedAt: number;
  signalAt: number;
  entryFee: number;
  slipCash: number;
  reasons: string[];
  barsHeld: number;
}

interface Pending {
  kind: 'entry' | 'exit';
  executeAt: number;
  side: Side;
  stop: number;
  target: number;
  reasons: string[];
  signalAt: number;
  exitReason?: string;
  stopFrac?: number;
  targetFrac?: number;
}

function specOf(symbol: string, specs?: Record<string, SymbolSpec>): SymbolSpec {
  return (
    specs?.[symbol] || {
      symbol,
      base: symbol.replace(/USDT$/, ''),
      group: 'us',
      underlyingType: 'EQUITY',
      contractType: 'TRADIFI_PERPETUAL',
      pricePrecision: 2,
      quantityPrecision: 2,
      tickSize: 0.01,
      stepSize: 0.01,
      minQty: 0.01,
      minNotional: 5,
      maxLeverage: 10,
    }
  );
}

export function intrabarExit(candle: Candle, side: Side, stop: number, target: number): { price: number; reason: string } | null {
  if (side === 'long') {
    const hitStop = candle.l <= stop;
    const hitTarget = candle.h >= target;
    if (hitStop) return { price: Math.min(stop, candle.o), reason: '止损' };
    if (hitTarget) return { price: target, reason: '止盈' };
    return null;
  }
  const hitStop = candle.h >= stop;
  const hitTarget = candle.l <= target;
  if (hitStop) return { price: Math.max(stop, candle.o), reason: '止损' };
  if (hitTarget) return { price: target, reason: '止盈' };
  return null;
}

function fundingPnl(points: FundingPoint[] | undefined, side: Side, qty: number, mark: number, from: number, to: number): number {
  if (!points?.length) return 0;
  let pnl = 0;
  for (const p of points) {
    if (p.t > from && p.t <= to) {
      const pay = qty * (p.markPrice ?? mark) * p.rate;
      pnl += side === 'long' ? -pay : pay;
    }
  }
  return pnl;
}

function slipPrice(price: number, side: Side, kind: 'entry' | 'exit' | 'stop' | 'target', slippage: number): number {
  const adverse = slippage;
  if (kind === 'entry') return side === 'long' ? price * (1 + adverse) : price * (1 - adverse);
  return side === 'long' ? price * (1 - adverse) : price * (1 + adverse);
}

export function runBacktest(
  strategy: Strategy,
  data: Record<string, Candle[]>,
  opts: BacktestOptions = {},
): BacktestResult {
  const symbols = (opts.symbols ?? strategy.symbols).filter((s) => (data[s]?.length ?? 0) >= 5);
  const fee = opts.fee ?? TAKER_FEE;
  const slippage = opts.slippage ?? 0.0002;
  const starting = opts.starting ?? 10_000;
  const tf = TF_MS[strategy.timeframe as Timeframe] || TF_MS['4h'];
  const warmup = opts.warmup ?? 60;
  const flatten = opts.flatten !== false;

  let wallet = starting;
  const positions = new Map<string, Pos>();
  const pending = new Map<string, Pending>();
  const trades: ClosedTrade[] = [];
  const signals: { t: number; symbol: string; side: Side }[] = [];
  const equity: EquityPoint[] = [];
  const entryTimes = new Map<string, number[]>();
  const lastExitAt = new Map<string, number>();

  const events: { symbol: string; i: number; t: number }[] = [];
  for (const symbol of symbols) {
    data[symbol].forEach((c, i) => events.push({ symbol, i, t: c.t }));
  }
  events.sort((a, b) => a.t - b.t || a.symbol.localeCompare(b.symbol));
  const cursor: Record<string, number> = {};
  const visible: Record<string, Candle[]> = {};
  for (const symbol of symbols) {
    cursor[symbol] = 0;
    visible[symbol] = [];
  }
  const catchUp = (t: number) => {
    for (const symbol of symbols) {
      const rows = data[symbol];
      const seen = visible[symbol];
      let i = cursor[symbol];
      while (i < rows.length && rows[i].t <= t) {
        seen.push(rows[i]);
        i += 1;
      }
      cursor[symbol] = i;
    }
  };

  const corr = (a: string, b: string) => (a === b ? 1 : 0);

  function mtm(markOf: (symbol: string, fallback: number) => number, t: number) {
    let v = wallet;
    for (const pos of positions.values()) {
      const mark = markOf(pos.symbol, pos.entry);
      const gross = (pos.side === 'long' ? mark - pos.entry : pos.entry - mark) * pos.qty;
      const fund = fundingPnl(opts.funding?.[pos.symbol], pos.side, pos.qty, mark, pos.openedAt, t);
      v += pos.margin + gross + fund - mark * pos.qty * fee;
    }
    equity.push({ t, v });
  }

  function closeAt(pos: Pos, raw: number, reason: string, when: number, kind: 'exit' | 'stop' | 'target') {
    const fill = slipPrice(raw, pos.side, kind === 'exit' ? 'exit' : kind, slippage);
    const exitFee = Math.abs(fill * pos.qty) * fee;
    const fund = fundingPnl(opts.funding?.[pos.symbol], pos.side, pos.qty, fill, pos.openedAt, when);
    const gross = (pos.side === 'long' ? fill - pos.entry : pos.entry - fill) * pos.qty;
    const slipCash = pos.slipCash + Math.abs(fill - raw) * pos.qty;
    const pnl = gross - pos.entryFee - exitFee + fund;
    wallet += pos.margin + gross - exitFee + fund;
    trades.push({
      id: `bt-${pos.symbol}-${pos.openedAt}`,
      source: 'backtest',
      strategyId: strategy.id,
      symbol: pos.symbol,
      side: pos.side,
      qty: pos.qty,
      entry: pos.entry,
      exit: fill,
      stop: pos.stop,
      target: pos.target,
      signalAt: pos.signalAt,
      openedAt: pos.openedAt,
      closedAt: when,
      fee: pos.entryFee + exitFee,
      funding: fund,
      slippage: slipCash,
      pnl,
      plannedLoss: pos.plannedLoss,
      exitReason: reason,
      reasons: pos.reasons,
      example: false,
    });
    positions.delete(pos.symbol);
    lastExitAt.set(pos.symbol, when);
  }

  // 同一时间先统一处理所有合约开盘，再处理柱内止损和收盘信号。
  for (let begin = 0; begin < events.length;) {
    let end = begin + 1;
    while (end < events.length && events[end].t === events[begin].t) end++;
    const frame = events.slice(begin, end);
    begin = end;
    for (const ev of frame) {
      const candles = data[ev.symbol];
      const c = candles[ev.i];
      const pend = pending.get(ev.symbol);
      if (pend && c.t >= pend.executeAt && !(c.v > 0)) {
        if (pend.kind === 'entry') pending.delete(ev.symbol);
        continue;
      }
      if (pend && pend.kind === 'exit' && c.t > pend.executeAt) pend.executeAt = c.t;
      if (pend && c.t > pend.executeAt) pending.delete(ev.symbol);
      if (pend && c.t === pend.executeAt && c.v > 0 && c.t >= pend.signalAt) {
        pending.delete(ev.symbol);
        if (pend.kind === 'exit') {
          const pos = positions.get(ev.symbol);
          if (pos) closeAt(pos, c.o, pend.exitReason || '信号平仓', c.t, 'exit');
        } else if (!positions.has(ev.symbol)) {
          const fill = slipPrice(c.o, pend.side, 'entry', slippage);
          let stop = pend.stop;
          let target = pend.target;
          if (pend.stopFrac != null && pend.targetFrac != null) {
            stop = pend.side === 'long' ? fill * (1 - pend.stopFrac) : fill * (1 + pend.stopFrac);
            target = pend.side === 'long' ? fill * (1 + pend.targetFrac) : fill * (1 - pend.targetFrac);
          }
          const stopOk = pend.side === 'long' ? stop < fill && target > fill : stop > fill && target < fill;
          if (!stopOk) {
            /* 开盘价已经穿过止损或止盈，放弃 */
          } else {
            const spec = specOf(ev.symbol, opts.specs);
            const equityNow = wallet + [...positions.values()].reduce((s, p) => s + p.margin, 0);
            const sized = orderSize({
              equity: equityNow,
              entry: fill,
              stop,
              available: wallet,
              contractMax: spec.maxLeverage,
              step: spec.stepSize,
              minQty: spec.minQty,
            });
            const openRisk = [...positions.values()].map((p) => ({
              symbol: p.symbol,
              side: p.side,
              plannedLoss: p.plannedLoss,
              unrealized: 0,
            }));
            const lastRate = (opts.funding?.[ev.symbol] || []).filter((f) => f.t <= c.t).at(-1)?.rate ?? null;
            const decision = sized
              ? evaluateRisk({
                  symbol: ev.symbol,
                  side: pend.side,
                  plannedLoss: sized.plannedLoss,
                  equity: equityNow,
                  positions: openRisk,
                  pauseNew: false,
                  corr,
                  fundingRate: lastRate,
                })
              : { ok: false, reasons: ['数量不够'] };
            if (sized && decision.ok && sized.notional >= spec.minNotional && wallet >= sized.margin + sized.notional * fee) {
            const qty = sized.qty;
            const planned = sized.plannedLoss;
            const margin = sized.margin;
            const entryFee = sized.notional * fee;
              wallet -= margin + entryFee;
              positions.set(ev.symbol, {
                symbol: ev.symbol,
                side: pend.side,
                qty,
                entry: fill,
                rawEntry: c.o,
                stop,
                target,
                margin,
                plannedLoss: planned,
                openedAt: c.t,
                signalAt: pend.signalAt,
                entryFee,
                slipCash: Math.abs(fill - c.o) * qty,
                reasons: pend.reasons,
                barsHeld: 0,
              });
              const opened = entryTimes.get(ev.symbol) ?? [];
              opened.push(c.t);
              entryTimes.set(ev.symbol, opened);
            }
          }
        }
      }

    }
    for (const ev of frame) {
      const candles = data[ev.symbol];
      const c = candles[ev.i];
      if (!(c.v > 0)) continue;
      const pos = positions.get(ev.symbol);
      if (pos) {
        pos.barsHeld += 1;
        const hit = intrabarExit(c, pos.side, pos.stop, pos.target);
        if (hit) closeAt(pos, hit.price, hit.reason, c.t + tf - 1, hit.reason === '止损' ? 'stop' : 'target');
      }

      if (ev.i >= warmup - 1 && candles[ev.i + 1]) {
        catchUp(c.t);
        const all = visible;
        const held = positions.get(ev.symbol);
        const decision = strategy.decide({
          symbol: ev.symbol,
          candles: all[ev.symbol],
          all,
          params: strategy.params,
          recentEntries: (entryTimes.get(ev.symbol) ?? []).filter((t) => c.t - t < 60 * 60 * 1000),
          lastExitAt: lastExitAt.get(ev.symbol),
          position: held
            ? { side: held.side, entry: held.entry, openedAt: held.openedAt, barsHeld: held.barsHeld }
            : undefined,
        });
        const next = candles[ev.i + 1];
        if (held && decision.exit && !pending.has(ev.symbol)) {
          pending.set(ev.symbol, {
            kind: 'exit',
            executeAt: next.t,
            side: held.side,
            stop: held.stop,
            target: held.target,
            reasons: held.reasons,
            signalAt: c.t + tf,
            exitReason: decision.exit.reason,
          });
        } else if (!held && !pending.has(ev.symbol) && decision.entry) {
          signals.push({ t: c.t + tf, symbol: ev.symbol, side: decision.entry.side });
          pending.set(ev.symbol, {
            kind: 'entry',
            executeAt: next.t,
            side: decision.entry.side,
            stop: decision.entry.stop,
            target: decision.entry.target,
            stopFrac: decision.entry.stopFrac,
            targetFrac: decision.entry.targetFrac,
            reasons: decision.entry.reasons,
            signalAt: c.t + tf,
          });
        }
      }
    }
    const c = frame[0];
    catchUp(c.t);
    mtm((symbol, fallback) => {
      const last = visible[symbol];
      return last.length ? last[last.length - 1].c : fallback;
    }, c.t + tf);
  }

  if (flatten) {
    for (const pos of [...positions.values()]) {
      const series = data[pos.symbol];
      const last = series.filter(c => c.v > 0).at(-1)!;
      closeAt(pos, last.c, '样本结束', last.t + tf, 'exit');
    }
    const lastT = equity.length ? equity[equity.length - 1].t : 0;
    equity.push({ t: lastT, v: wallet });
  }

  const times = events.map((e) => e.t);
  const start = times[0] ?? 0;
  const end = times.length ? times[times.length - 1] + tf : 0;
  const finalEquity = equity.length ? equity[equity.length - 1].v : wallet;
  let peak = starting;
  let maxDrawdown = 0;
  const drawdown = equity.map((p) => {
    peak = Math.max(peak, p.v);
    const dd = peak > 0 ? (p.v / peak - 1) * 100 : 0;
    if (dd < maxDrawdown) maxDrawdown = dd;
    return dd;
  });
  const buyHold = buyAndHold(symbols, data, starting, fee, warmup);
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const avgWin = avg(wins.map((t) => t.pnl));
  const avgLoss = Math.abs(avg(losses.map((t) => t.pnl)));
  return {
    strategyId: strategy.id,
    trades,
    equity,
    drawdown,
    buyHold,
    signals,
    stats: {
      netReturn: (finalEquity / starting - 1) * 100,
      maxDrawdown,
      trades: trades.length,
      winRate: trades.length ? (wins.length / trades.length) * 100 : 0,
      payoff: avgLoss > 0 ? avgWin / avgLoss : wins.length ? Infinity : 0,
      finalEquity,
    },
    window: { start, end },
  };
}

function buyAndHold(symbols: string[], data: Record<string, Candle[]>, starting: number, fee: number, warmup: number): number[] {
  if (!symbols.length) return [];
  const firsts = symbols.map((s) => data[s][Math.min(warmup, data[s].length - 1)]).filter(Boolean);
  if (!firsts.length) return [];
  const each = starting / symbols.length;
  const units = symbols.map((s) => {
    const c = data[s][Math.min(warmup, data[s].length - 1)];
    return (each * (1 - fee)) / c.o;
  });
  const len = Math.max(...symbols.map((s) => data[s].length));
  const out: number[] = [];
  for (let i = 0; i < len; i++) {
    let v = 0;
    symbols.forEach((s, k) => {
      const c = data[s][Math.min(i, data[s].length - 1)];
      v += units[k] * c.c;
    });
    out.push(v);
  }
  return out;
}

function sameSign(a: number, b: number): boolean {
  if (Math.abs(a) < 0.05 && Math.abs(b) < 0.05) return true;
  return a === 0 || b === 0 ? Math.abs(a - b) < 0.5 : a > 0 === b > 0;
}

export function assessStrategy(
  strategy: Strategy,
  data: Record<string, Candle[]>,
  opts: BacktestOptions = {},
): { result: BacktestResult; doubled: BacktestResult; checks: CheckItem[] } {
  const result = runBacktest(strategy, data, opts);
  const doubled = runBacktest(strategy, data, { ...opts, fee: (opts.fee ?? TAKER_FEE) * 2, slippage: (opts.slippage ?? 0.0002) * 2 });
  const cut = 0.85;
  const sliced: Record<string, Candle[]> = {};
  for (const s of strategy.symbols) {
    const cs = data[s];
    if (cs?.length) sliced[s] = cs.slice(0, Math.max(10, Math.floor(cs.length * cut)));
  }
  const truncated = runBacktest(strategy, sliced, { ...opts, flatten: true });
  const cutTime = Math.min(
    ...strategy.symbols.map((s) => sliced[s]?.[sliced[s].length - 1]?.t ?? Infinity),
  );
  const fullSig = result.signals.filter((s) => s.t <= cutTime).map((s) => `${s.t}|${s.symbol}|${s.side}`);
  const cutSig = truncated.signals.filter((s) => s.t <= cutTime).map((s) => `${s.t}|${s.symbol}|${s.side}`);
  const truncationOk = fullSig.length > 0 && fullSig.join(',') === cutSig.join(',');

  const neighborRuns = strategy.neighbors.map((patch) => runBacktest(withParams(strategy, patch), data, opts));
  const stable = neighborRuns.every((r) => sameSign(r.stats.netReturn, result.stats.netReturn));

  const span = result.window.end - result.window.start;
  const blindStart = result.window.start + span * 0.8;
  const blind = result.trades.filter((t) => t.openedAt >= blindStart);
  const blindPnl = blind.reduce((s, t) => s + t.pnl, 0);

  const solos = strategy.symbols
    .filter((s) => (data[s]?.length ?? 0) > 30)
    .map((s) => runBacktest(strategy, data, { ...opts, symbols: [s] }));
  const soloPos = solos.filter((r) => r.stats.netReturn > 0).length;

  const pnlSum = result.trades.reduce((s, t) => s + t.pnl, 0);
  const endWallet = result.stats.finalEquity;
  const reconOk = Math.abs(pnlSum - (endWallet - (opts.starting ?? 10_000))) < 0.05;

  const hasFunding = strategy.symbols.some((s) => (opts.funding?.[s]?.length ?? 0) > 0);
  const checks: CheckItem[] = [
    {
      name: '未来函数截断测试',
      status: !fullSig.length && !cutSig.length ? '部分' : truncationOk ? '通过' : '未通过',
      detail: !fullSig.length && !cutSig.length ? '没有重叠信号可供核验' : truncationOk ? '截掉末段后，重叠区间的信号一致' : '截断后信号不一致',
    },
    {
      name: '成本已计入手续费、滑点、资金费',
      status: '部分',
      detail: hasFunding ? '已计入手续费、滑点及已取得的资金费，未验证结算覆盖，缺少标记价时用估值价' : '手续费与滑点已计入；这段没有资金费记录，资金费按 0',
    },
    {
      name: '双倍成本仍为正',
      status: doubled.stats.netReturn > 0 ? '通过' : '未通过',
      detail: `双倍成本后 ${doubled.stats.netReturn.toFixed(1)}%`,
    },
    {
      name: '参数邻域稳定',
      status: stable ? '通过' : '未通过',
      detail: stable ? '邻域参数没有把收益方向翻过来' : '邻域参数改变了收益方向',
    },
    {
      name: '尾段回放区间为正',
      status: blind.length === 0 ? '未通过' : blindPnl > 0 ? '通过' : '未通过',
      detail: blind.length === 0 ? '尾段回放区间没有成交' : `开发样本后 20% 时间净盈亏 ${blindPnl.toFixed(2)} U`,
    },
    {
      name: '样本数 ≥ 30',
      status: result.trades.length >= 30 ? '通过' : '未通过',
      detail: `${result.trades.length} 笔`,
    },
    {
      name: '更换标的后仍有效',
      status: solos.length <= 1 ? '部分' : soloPos === solos.length ? '通过' : soloPos === 0 ? '未通过' : '部分',
      detail: solos.length <= 1 ? '可比较的标的不足' : `${soloPos} / ${solos.length} 个标的净收益为正`,
    },
    {
      name: '逐根 K 线对账',
      status: reconOk ? '通过' : '未通过',
      detail: reconOk ? '逐笔盈亏之和等于权益变化' : '逐笔盈亏与权益对不上',
    },
    {
      name: '代码复核',
      status: '待复核',
      detail: '需要人读一遍策略和回测',
    },
  ];
  return { result, doubled, checks };
}

export function splitOf(time: number, window: { start: number; end: number }): '训练' | '顺序验证' | '尾段回放' {
  const span = window.end - window.start;
  if (time < window.start + span * 0.6) return '训练';
  if (time < window.start + span * 0.8) return '顺序验证';
  return '尾段回放';
}
