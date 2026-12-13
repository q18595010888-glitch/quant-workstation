import { aggregate } from './market';
import { TF_MS } from './format';
import type { Candle, Side } from './types';
import type { Signal, Strategy, StrategyContext } from './strategies';

const HOUR = 60 * 60 * 1000;
const MINUTE = TF_MS['1m'];
const COOLDOWN_BARS = 5;

const CONCLUSION =
  '回测用的是 BTC、ETH、SOL 的 1 分钟线，2024-07-01 到 2026-11-30 UTC。2025 年以后扣成本后接近亏光。胜率大约 26% 到 34%，平均每笔扣成本后约亏 0.14%。新闻没有进入回测，软件也还没有接新闻，不能把没测过的新闻过滤说成优势。这不是已经验证能赚钱的策略。';

function emaSeries(values: number[], n: number): number[] {
  const out: number[] = [];
  const k = 2 / (n + 1);
  for (let i = 0; i < values.length; i++) {
    if (i === 0) out.push(values[0]);
    else out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function closedHours(candles: Candle[]): Candle[] {
  const last = candles[candles.length - 1];
  if (!last) return [];
  const barClose = last.t + MINUTE;
  return aggregate(candles, TF_MS['1h']).filter((bar) => bar.t + TF_MS['1h'] <= barClose);
}

export function hourBias(candles: Candle[]): 'long' | 'short' | null {
  const hours = closedHours(candles);
  if (hours.length < 23) return null;
  const ema = emaSeries(hours.map((bar) => bar.c), 20);
  const i = hours.length - 1;
  const up = hours[i].c > ema[i] && ema[i] > ema[i - 3];
  const down = hours[i].c < ema[i] && ema[i] < ema[i - 3];
  if (up) return 'long';
  if (down) return 'short';
  return null;
}

function mean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function underCap(ctx: StrategyContext, cap: number): boolean {
  const now = ctx.candles[ctx.candles.length - 1]?.t ?? 0;
  const count = (ctx.recentEntries ?? []).filter((t) => now - t < HOUR && t <= now).length;
  return count < cap;
}

function cooled(ctx: StrategyContext): boolean {
  const now = ctx.candles[ctx.candles.length - 1]?.t ?? 0;
  if (ctx.lastExitAt == null) return true;
  return now >= ctx.lastExitAt + COOLDOWN_BARS * MINUTE;
}

function takerRatio(bar: Candle): number | null {
  if (!(bar.v > 0) || bar.tb == null || !Number.isFinite(bar.tb)) return null;
  return bar.tb / bar.v;
}

function signalFrom(side: Side, close: number, stopFrac: number, targetFrac: number, reasons: string[]): Signal {
  return {
    side,
    stop: side === 'long' ? close * (1 - stopFrac) : close * (1 + stopFrac),
    target: side === 'long' ? close * (1 + targetFrac) : close * (1 - targetFrac),
    stopFrac,
    targetFrac,
    reasons,
  };
}

interface RuleSpec {
  id: string;
  name: string;
  lookback: number;
  volMult: number;
  takerMult: number;
  takerLong: number;
  takerShort: number;
  upper: number;
  stopFrac: number;
  targetFrac: number;
  timeBars: number;
  cap: number;
  useBreak: boolean;
  useVolume: boolean;
  useTakerBurst: boolean;
  useLocation: boolean;
}

function makeRule(spec: RuleSpec): Strategy {
  return {
    id: spec.id,
    name: spec.name,
    detail: 'BTC · ETH · SOL · 1 分钟 · 观察 · 回测后应放弃',
    source: '回测后应放弃，默认不开模拟仓，也不下实盘。',
    approximation: CONCLUSION,
    role: 'strategy',
    symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
    timeframe: '1m',
    defaultMode: 'observe',
    abandoned: true,
    params: {},
    neighbors: [],
    tunes: [],
    decide(ctx) {
      const candles = ctx.candles;
      const i = candles.length - 1;
      if (i < 30) return {};
      const bias = hourBias(candles);
      const held = ctx.position;
      if (held) {
        if (held.barsHeld >= spec.timeBars) return { exit: { reason: '时间止损' } };
        if (held.side === 'long' && bias !== 'long') return { exit: { reason: '1 小时方向不再支持' } };
        if (held.side === 'short' && bias !== 'short') return { exit: { reason: '1 小时方向不再支持' } };
        return {};
      }
      if (!bias || !underCap(ctx, spec.cap) || !cooled(ctx)) return {};
      const bar = candles[i];
      const ratio = takerRatio(bar);
      if (ratio == null) return {};
      const prior = candles.slice(i - spec.lookback, i);
      const volBase = mean(candles.slice(i - 20, i).map((item) => item.v));
      const takerBase = mean(candles.slice(i - 30, i).map((item) => item.tb ?? 0));
      const sellBase = mean(candles.slice(i - 30, i).map((item) => Math.max(0, item.v - (item.tb ?? 0))));
      const span = bar.h - bar.l;
      if (bias === 'long') {
        if (spec.useBreak && !(bar.c > Math.max(...prior.map((item) => item.h)))) return {};
        if (spec.useVolume && !(volBase > 0 && bar.v >= spec.volMult * volBase)) return {};
        if (spec.useTakerBurst && !(takerBase > 0 && (bar.tb ?? 0) >= spec.takerMult * takerBase)) return {};
        if (!(ratio >= spec.takerLong)) return {};
        if (spec.useLocation && !(span > 0 && bar.c >= bar.l + spec.upper * span)) return {};
        return {
          entry: signalFrom('long', bar.c, spec.stopFrac, spec.targetFrac, [
            `${spec.name} 做多`,
            '1 小时方向向上，并且 1 分钟条件同时成立',
          ]),
        };
      }
      const sell = bar.v - (bar.tb ?? 0);
      if (spec.useBreak && !(bar.c < Math.min(...prior.map((item) => item.l)))) return {};
      if (spec.useVolume && !(volBase > 0 && bar.v >= spec.volMult * volBase)) return {};
      if (spec.useTakerBurst && !(sellBase > 0 && sell >= spec.takerMult * sellBase)) return {};
      if (!(ratio <= spec.takerShort)) return {};
      if (spec.useLocation && !(span > 0 && bar.c <= bar.l + (1 - spec.upper) * span)) return {};
      return {
        entry: signalFrom('short', bar.c, spec.stopFrac, spec.targetFrac, [
          `${spec.name} 做空`,
          '1 小时方向向下，并且 1 分钟条件同时成立',
        ]),
      };
    },
  };
}

/** 参数与冻结文件一致，不因回测结果改动。 */
export const SHORT_RULES: Strategy[] = [
  makeRule({
    id: 's1_flow',
    name: '1小时方向+放量突破',
    lookback: 10,
    volMult: 1.8,
    takerMult: 0,
    takerLong: 0.55,
    takerShort: 0.45,
    upper: 0.67,
    stopFrac: 0.0025,
    targetFrac: 0.004,
    timeBars: 45,
    cap: 3,
    useBreak: true,
    useVolume: true,
    useTakerBurst: false,
    useLocation: false,
  }),
  makeRule({
    id: 's2_flow',
    name: '1小时方向+主动买卖失衡',
    lookback: 10,
    volMult: 0,
    takerMult: 2.5,
    takerLong: 0.6,
    takerShort: 0.4,
    upper: 0.67,
    stopFrac: 0.003,
    targetFrac: 0.0045,
    timeBars: 40,
    cap: 3,
    useBreak: false,
    useVolume: false,
    useTakerBurst: true,
    useLocation: true,
  }),
  makeRule({
    id: 's3_flow',
    name: '结构+放量+主动资金共振',
    lookback: 8,
    volMult: 2,
    takerMult: 2,
    takerLong: 0.58,
    takerShort: 0.42,
    upper: 0.67,
    stopFrac: 0.0028,
    targetFrac: 0.005,
    timeBars: 50,
    cap: 2,
    useBreak: true,
    useVolume: true,
    useTakerBurst: true,
    useLocation: false,
  }),
];
