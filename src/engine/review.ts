import { runBacktest, type BacktestOptions, type BacktestResult } from './backtest';
import { fmtSigned } from './format';
import { STRATEGIES, withParams, type Strategy } from './strategies';
import type { Candle, Timeframe } from './types';

/** 自动复盘的周期。到点就跑，不在软件里等人点确认。 */
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** 一段里少过这个笔数，就不判断好坏，停止开新仓。 */
export const MIN_TRADES = 5;
/** 近期权益回撤到这个数或更差，停止开新仓。单位是百分比。 */
export const DRAWDOWN_PAUSE = -12;
const BETTER = 0.01;

const MIN_SPAN_MS: Record<Timeframe, number> = {
  '1m': 12 * 60 * 60 * 1000,
  '15m': 3 * 24 * 60 * 60 * 1000,
  '1h': 7 * 24 * 60 * 60 * 1000,
  '4h': 14 * 24 * 60 * 60 * 1000,
  '1d': 40 * 24 * 60 * 60 * 1000,
};

export const PARAM_LABEL: Record<string, string> = {
  lookback: '回看根数',
  swing: '摆动窗口',
  reward: '止盈倍数',
  atrMult: '止损 ATR 倍数',
  hours: '突破窗口',
  breakBars: '突破根数',
  bars: '突破根数',
  stopBps: '止损 bp',
  targetBps: '止盈 bp',
};

export type ReviewAction = 'keep' | 'pause' | 'change' | 'observe' | 'wait';

export interface WindowScore {
  trades: number;
  pnl: number;
  maxDrawdown: number;
}

export interface ParamChange {
  key: string;
  from: number;
  to: number;
}

export interface ReviewDecision {
  strategyId: string;
  action: ReviewAction;
  reason: string;
  param: ParamChange | null;
  params: Record<string, number>;
  recent: WindowScore | null;
  held: WindowScore | null;
}

export function skipUiBacktest(strat: { timeframe: string; abandoned?: boolean } | undefined, barCount = 0): boolean {
  if (!strat) return true;
  return Boolean(strat.abandoned) || strat.timeframe === '1m' || barCount > 8_000;
}

export function reviewActionLabel(action: ReviewAction): string {
  switch (action) {
    case 'keep':
      return '继续运行';
    case 'pause':
      return '暂停开新仓';
    case 'change':
      return '参数已改';
    case 'observe':
      return '观察';
    case 'wait':
      return '等待数据';
  }
}

export function warmupBars(strategy: Strategy): number {
  switch (strategy.id) {
    case 'breakout_1h':
      return 250;
    case 'breakout_40d':
      return 110;
    case 'laoemo_trend':
      return 140;
    case 'range_va':
      return Math.ceil((strategy.params.lookback ?? 48) + 8);
    case 'rule_123':
      return 48;
    case 'two_b':
      return 30;
    case 'm1_break':
      return 40;
    case 's1_flow':
    case 's2_flow':
    case 's3_flow':
      return 1_500;
    default:
      return 20;
  }
}

export function judgeWindows(recent: WindowScore, held: WindowScore): { action: 'keep' | 'pause'; reason: string } {
  if (recent.trades < MIN_TRADES) {
    return {
      action: 'pause',
      reason: `近期只有 ${recent.trades} 笔，少于 ${MIN_TRADES} 笔，还不能判断，先停止开新仓，历史保留`,
    };
  }
  if (recent.maxDrawdown <= DRAWDOWN_PAUSE) {
    return {
      action: 'pause',
      reason: `近期最大回撤 ${recent.maxDrawdown.toFixed(1)}%，达到 ${DRAWDOWN_PAUSE}%，停止开新仓，历史保留`,
    };
  }
  if (recent.pnl < 0) {
    return {
      action: 'pause',
      reason: `近期 ${recent.trades} 笔、净盈亏 ${fmtSigned(recent.pnl, 2)} U，扣费后为负，停止开新仓，历史保留`,
    };
  }
  return {
    action: 'keep',
    reason: `近期 ${recent.trades} 笔、净盈亏 ${fmtSigned(recent.pnl, 2)} U，对照段 ${held.trades} 笔、净盈亏 ${fmtSigned(held.pnl, 2)} U，近期最大回撤 ${recent.maxDrawdown.toFixed(1)}%，继续运行`,
  };
}

export function acceptParamChange(input: {
  recent: WindowScore;
  held: WindowScore;
  altRecent: WindowScore;
  altHeld: WindowScore;
}): boolean {
  if (input.recent.trades < MIN_TRADES || input.held.trades < MIN_TRADES) return false;
  if (input.altRecent.trades < MIN_TRADES || input.altHeld.trades < MIN_TRADES) return false;
  if (!(input.altRecent.pnl > input.recent.pnl + BETTER)) return false;
  if (input.altHeld.pnl < input.held.pnl - BETTER) return false;
  return true;
}

interface Split {
  heldFrom: number;
  heldTo: number;
  recentFrom: number;
  recentTo: number;
}

function splitOf(strategy: Strategy, data: Record<string, Candle[]>, warm: number): Split | null {
  const tf = strategy.timeframe;
  const spanNeed = MIN_SPAN_MS[tf] * 2;
  let start = -Infinity;
  let end = Infinity;
  for (const symbol of strategy.symbols) {
    const rows = data[symbol];
    if (!rows || rows.length <= warm + 2) return null;
    start = Math.max(start, rows[warm].t);
    end = Math.min(end, rows[rows.length - 1].t);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < spanNeed) return null;
  const mid = start + (end - start) / 2;
  return { heldFrom: start, heldTo: mid, recentFrom: mid, recentTo: end };
}

function scoreWindow(result: BacktestResult, from: number, to: number, inclusiveEnd: boolean): WindowScore {
  const trades = result.trades.filter((t) => t.openedAt >= from && (inclusiveEnd ? t.openedAt <= to : t.openedAt < to));
  const pnl = trades.reduce((s, t) => s + t.pnl, 0);
  const pts = result.equity.filter((p) => p.t >= from && p.t <= to);
  let peak = pts[0]?.v ?? 0;
  let maxDrawdown = 0;
  for (const p of pts) {
    if (!(p.v > 0)) continue;
    peak = Math.max(peak, p.v);
    maxDrawdown = Math.min(maxDrawdown, (p.v / peak - 1) * 100);
  }
  return { trades: trades.length, pnl, maxDrawdown };
}

function pair(result: BacktestResult, split: Split): { recent: WindowScore; held: WindowScore } {
  return {
    held: scoreWindow(result, split.heldFrom, split.heldTo, false),
    recent: scoreWindow(result, split.recentFrom, split.recentTo, true),
  };
}

function blank(strategy: Strategy, action: ReviewAction, reason: string): ReviewDecision {
  return {
    strategyId: strategy.id,
    action,
    reason,
    param: null,
    params: { ...strategy.params },
    recent: null,
    held: null,
  };
}

export function reviewStrategy(
  strategy: Strategy,
  data: Record<string, Candle[]>,
  opts: BacktestOptions = {},
): ReviewDecision {
  if (strategy.role === 'filter') {
    return blank(strategy, 'keep', '过滤规则不单独开仓，也不替换参数');
  }
  const warm = warmupBars(strategy);
  const split = splitOf(strategy, data, warm);
  if (!split) {
    const waiting = '历史 K 线不够分成近期观察和更早对照，评估在等数据';
    if (strategy.defaultMode !== 'running') {
      return blank(strategy, 'observe', `新策略先观察。${waiting}，也不会因为它的回测就接替正在运行的策略`);
    }
    return blank(strategy, 'wait', waiting);
  }
  const runOpts: BacktestOptions = { ...opts, warmup: warm };
  const current = runBacktest(strategy, data, runOpts);
  const base = pair(current, split);
  if (strategy.defaultMode !== 'running') {
    const seen = judgeWindows(base.recent, base.held);
    return {
      ...blank(
        strategy,
        'observe',
        `新策略先观察，不会因为一次回测就接替正在运行的策略。这次看到：${seen.reason}`,
      ),
      recent: base.recent,
      held: base.held,
    };
  }

  let chosen = base;
  let param: ParamChange | null = null;
  const tunes = (strategy.tunes ?? []).filter((patch) => {
    const key = Object.keys(patch)[0];
    return key != null && patch[key] !== strategy.params[key];
  });
  const accepted: { patch: Record<string, number>; scores: { recent: WindowScore; held: WindowScore } }[] = [];
  for (const patch of tunes) {
    const alt = pair(runBacktest(withParams(strategy, patch), data, runOpts), split);
    if (!acceptParamChange({ recent: base.recent, held: base.held, altRecent: alt.recent, altHeld: alt.held })) continue;
    if (judgeWindows(alt.recent, alt.held).action !== 'keep') continue;
    accepted.push({ patch, scores: alt });
  }
  accepted.sort((a, b) => b.scores.recent.pnl - a.scores.recent.pnl);
  const best = accepted[0];
  if (best) {
    const key = Object.keys(best.patch)[0];
    chosen = best.scores;
    param = { key, from: strategy.params[key], to: best.patch[key] };
  }

  const judgment = judgeWindows(chosen.recent, chosen.held);
  if (!param) {
    return {
      strategyId: strategy.id,
      action: judgment.action,
      reason: judgment.reason,
      param: null,
      params: { ...strategy.params },
      recent: base.recent,
      held: base.held,
    };
  }
  const label = PARAM_LABEL[param.key] || param.key;
  return {
    strategyId: strategy.id,
    action: 'change',
    reason: `把${label}从 ${param.from} 改成 ${param.to}。近期扣费后更好，更早的对照段没有变差。${judgment.reason}`,
    param,
    params: { ...strategy.params, [param.key]: param.to },
    recent: chosen.recent,
    held: chosen.held,
  };
}

export function sanitizeOverrides(raw: unknown): Record<string, Record<string, number>> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, Record<string, number>> = {};
  for (const strat of STRATEGIES) {
    const patch = (raw as Record<string, unknown>)[strat.id];
    if (!patch || typeof patch !== 'object') continue;
    const allowed = new Map<string, Set<number>>();
    for (const tune of strat.tunes ?? []) {
      for (const [key, value] of Object.entries(tune)) {
        if (!allowed.has(key)) allowed.set(key, new Set(strat.params[key] == null ? [] : [strat.params[key]]));
        if (typeof value === 'number') allowed.get(key)!.add(value);
      }
    }
    const keep: Record<string, number> = {};
    for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
      if (typeof value !== 'number' || !allowed.get(key)?.has(value)) continue;
      keep[key] = value;
    }
    if (Object.keys(keep).length) out[strat.id] = keep;
  }
  return out;
}

export interface StoredReview {
  at: number | null;
  nextAt: number | null;
  items: ReviewDecision[];
}

export function sanitizeReview(raw: unknown): StoredReview {
  const empty: StoredReview = { at: null, nextAt: null, items: [] };
  if (!raw || typeof raw !== 'object') return empty;
  const row = raw as { at?: unknown; nextAt?: unknown; items?: unknown };
  const known = new Set(STRATEGIES.map((s) => s.id));
  const actions = new Set<ReviewAction>(['keep', 'pause', 'change', 'observe', 'wait']);
  const items: ReviewDecision[] = [];
  if (Array.isArray(row.items)) {
    for (const item of row.items) {
      if (!item || typeof item !== 'object') continue;
      const it = item as Partial<ReviewDecision>;
      if (typeof it.strategyId !== 'string' || !known.has(it.strategyId)) continue;
      if (!it.action || !actions.has(it.action)) continue;
      items.push({
        strategyId: it.strategyId,
        action: it.action,
        reason: typeof it.reason === 'string' ? it.reason : '',
        param: it.param && typeof it.param === 'object' && typeof it.param.key === 'string' && typeof it.param.from === 'number' && typeof it.param.to === 'number' ? it.param : null,
        params: it.params && typeof it.params === 'object' ? { ...it.params } : {},
        recent: scoreOrNull(it.recent),
        held: scoreOrNull(it.held),
      });
    }
  }
  return {
    at: typeof row.at === 'number' ? row.at : null,
    nextAt: typeof row.nextAt === 'number' ? row.nextAt : null,
    items,
  };
}

function scoreOrNull(value: unknown): WindowScore | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Partial<WindowScore>;
  if (typeof row.trades !== 'number' || typeof row.pnl !== 'number' || typeof row.maxDrawdown !== 'number') return null;
  return { trades: row.trades, pnl: row.pnl, maxDrawdown: row.maxDrawdown };
}
