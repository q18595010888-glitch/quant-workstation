import { PULSE, PULSE_SYMBOLS } from './pulse';
import { SHORT_RULES } from './shortRules';
import { aggregate } from './market';
import { atr, closesOf, sma } from './indicators';
import { TF_MS } from './format';
import type { Candle, Side, StrategyMode, Timeframe } from './types';

export interface Signal {
  side: Side;
  stop: number;
  target: number;
  reasons: string[];
  /** 相对成交价的止损比例。有这个字段时，回测按下一根开盘价重算止损。 */
  stopFrac?: number;
  targetFrac?: number;
}

export interface PositionView {
  side: Side;
  entry: number;
  openedAt: number;
  barsHeld: number;
}

export interface StrategyContext {
  symbol: string;
  candles: Candle[];
  all: Record<string, Candle[]>;
  position?: PositionView;
  params: Record<string, number>;
  /** 滚动 60 分钟内已经开过的时间，用于频率帽。 */
  recentEntries?: number[];
  /** 上一笔平仓所在 K 线的开盘时间，用于冷却。 */
  lastExitAt?: number;
}

export interface StrategyDecision {
  entry?: Signal;
  exit?: { reason: string };
}

export interface Strategy {
  id: string;
  name: string;
  detail: string;
  source: string;
  approximation: string;
  role: 'strategy' | 'filter';
  symbols: string[];
  timeframe: Timeframe;
  defaultMode: StrategyMode;
  params: Record<string, number>;
  neighbors: Record<string, number>[];
  /** 自动复盘允许替换的参数。只含当前值附近的预定档，不含新规则。 */
  tunes?: Record<string, number>[];
  /** 回测后应放弃。默认观察，不能在模拟盘开仓。 */
  abandoned?: boolean;
  /** 从声明式文件导入。默认观察，不执行文件里的代码。 */
  imported?: boolean;
  decide: (ctx: StrategyContext) => StrategyDecision;
}

const CORE = ['BTCUSDT', 'ETHUSDT'];
const BOX = ['BTCUSDT', 'ETHUSDT', 'NVDAUSDT', 'SKHYNIXUSDT', 'SAMSUNGUSDT'];

function ema(values: number[], n: number): number[] {
  const out: number[] = [];
  const k = 2 / (n + 1);
  for (let i = 0; i < values.length; i++) {
    if (i === 0) out.push(values[0]);
    else out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function bullishEngulf(prev: Candle, c: Candle): boolean {
  return prev.c < prev.o && c.c > c.o && c.o <= prev.c && c.c >= prev.o && c.h >= prev.h && c.l <= prev.l;
}

function bearishEngulf(prev: Candle, c: Candle): boolean {
  return prev.c > prev.o && c.c < c.o && c.o >= prev.c && c.c <= prev.o && c.h >= prev.h && c.l <= prev.l;
}

function expanding(candles: Candle[], n = 16): boolean {
  const i = candles.length - 1;
  if (i < n * 2) return false;
  const a = candles.slice(i - 2 * n + 1, i - n + 1);
  const b = candles.slice(i - n + 1, i + 1);
  const hi = (xs: Candle[]) => Math.max(...xs.map((c) => c.h));
  const lo = (xs: Candle[]) => Math.min(...xs.map((c) => c.l));
  return hi(b) > hi(a) && lo(b) < lo(a);
}

function pivots(candles: Candle[], kind: 'high' | 'low', last = candles.length - 1): number[] {
  const out: number[] = [];
  const high = kind === 'high';
  for (let j = 2; j <= last - 2; j++) {
    const v = high ? candles[j].h : candles[j].l;
    let extreme = high ? -Infinity : Infinity;
    for (let k = j - 2; k <= j + 2; k++) {
      const x = high ? candles[k].h : candles[k].l;
      if (high ? x > extreme : x < extreme) extreme = x;
    }
    if (v === extreme) out.push(j);
  }
  return out;
}

/** 摆动点连线。不是手画的三点一线。 */
function trendlineShortSetup(candles: Candle[], last = candles.length - 1): { stop: number } | null {
  const i = last;
  if (i < 40) return null;
  const lows = pivots(candles, 'low', i);
  const highs = pivots(candles, 'high', i);
  if (lows.length < 2 || highs.length < 1) return null;
  const i2 = lows[lows.length - 1];
  const i1 = lows[lows.length - 2];
  if (!(candles[i2].l > candles[i1].l)) return null;
  const priorHighs = highs.filter((h) => h < i2);
  if (!priorHighs.length) return null;
  const hIdx = priorHighs[priorHighs.length - 1];
  const priorHigh = candles[hIdx].h;
  const slope = (candles[i2].l - candles[i1].l) / (i2 - i1);
  const lineAt = (k: number) => candles[i1].l + slope * (k - i1);
  let breakAt = -1;
  for (let k = i2 + 1; k <= i; k++) {
    if (candles[k].c < lineAt(k)) {
      breakAt = k;
      break;
    }
  }
  if (breakAt < 0 || i < breakAt + 2) return null;
  let maxHigh = -Infinity;
  for (let k = breakAt; k <= i; k++) maxHigh = Math.max(maxHigh, candles[k].h);
  if (maxHigh >= priorHigh) return null;
  let pullback = Infinity;
  for (let k = breakAt; k < i; k++) pullback = Math.min(pullback, candles[k].l);
  if (!(candles[i].c < pullback)) return null;
  return { stop: maxHigh };
}

function trendlineLongSetup(candles: Candle[], last = candles.length - 1): { stop: number } | null {
  const i = last;
  if (i < 40) return null;
  const lows = pivots(candles, 'low', i);
  const highs = pivots(candles, 'high', i);
  if (highs.length < 2 || lows.length < 1) return null;
  const i2 = highs[highs.length - 1];
  const i1 = highs[highs.length - 2];
  if (!(candles[i2].h < candles[i1].h)) return null;
  const priorLows = lows.filter((h) => h < i2);
  if (!priorLows.length) return null;
  const lIdx = priorLows[priorLows.length - 1];
  const priorLow = candles[lIdx].l;
  const slope = (candles[i2].h - candles[i1].h) / (i2 - i1);
  const lineAt = (k: number) => candles[i1].h + slope * (k - i1);
  let breakAt = -1;
  for (let k = i2 + 1; k <= i; k++) {
    if (candles[k].c > lineAt(k)) {
      breakAt = k;
      break;
    }
  }
  if (breakAt < 0 || i < breakAt + 2) return null;
  let minLow = Infinity;
  for (let k = breakAt; k <= i; k++) minLow = Math.min(minLow, candles[k].l);
  if (minLow <= priorLow) return null;
  let pullback = -Infinity;
  for (let k = breakAt; k < i; k++) pullback = Math.max(pullback, candles[k].h);
  if (!(candles[i].c > pullback)) return null;
  return { stop: minLow };
}

const rangeVa: Strategy = {
  id: 'range_va',
  name: '区间 VAL/VAH 反转',
  detail: 'BTC · ETH · NVDA · 海力士 · 三星',
  source: '提阿非罗近期视频里 VAH / VAL / POC 的用法归纳',
  approximation: '区间用最近 48 根 1 小时的最高最低，POC 用成交量分箱。不是他手画的 Volume Profile。',
  role: 'strategy',
  symbols: BOX,
  timeframe: '1h',
  defaultMode: 'running',
  params: { lookback: 48 },
  neighbors: [{ lookback: 36 }, { lookback: 60 }],
  tunes: [{ lookback: 36 }, { lookback: 48 }, { lookback: 60 }],
  decide(ctx) {
    const n = ctx.params.lookback ?? 48;
    const candles = ctx.candles;
    const i = candles.length - 1;
    if (i < n + 2) return {};
    if (expanding(candles)) return {};
    const win = candles.slice(i - n, i);
    const val = Math.min(...win.map((c) => c.l));
    const vah = Math.max(...win.map((c) => c.h));
    const span = vah - val;
    const mid = (vah + val) / 2;
    if (!(span > 0) || span / mid > 0.08 || span / mid < 0.004) return {};
    const bins = 12;
    const vol = new Array(bins).fill(0);
    for (const bar of win) {
      const b = Math.min(bins - 1, Math.max(0, Math.floor(((bar.c - val) / span) * bins)));
      vol[b] += bar.v;
    }
    const pocBin = vol.indexOf(Math.max(...vol));
    const poc = val + ((pocBin + 0.5) / bins) * span;
    const c = candles[i];
    const prev = candles[i - 1];
    const posInRange = (c.c - val) / span;
    const nearPoc = Math.abs(c.c - poc) / span < 0.12;
    if (nearPoc) return {};
    const held = ctx.position;
    if (held?.side === 'long' && c.c >= poc) return { exit: { reason: '到达 POC' } };
    if (held?.side === 'short' && c.c <= poc) return { exit: { reason: '到达 POC' } };
    if (held) return {};
    const buffer = span * 0.05;
    if (posInRange <= 0.18 && bullishEngulf(prev, c)) {
      const stop = Math.min(c.l, val) - buffer;
      const risk = c.c - stop;
      const target = poc - c.c > risk ? poc : vah;
      return {
        entry: {
          side: 'long',
          stop,
          target,
          reasons: ['程序近似的区间下沿 VAL 附近看涨吞没', 'POC 附近不开仓'],
        },
      };
    }
    if (posInRange >= 0.82 && bearishEngulf(prev, c)) {
      const stop = Math.max(c.h, vah) + buffer;
      const risk = stop - c.c;
      const target = c.c - poc > risk ? poc : val;
      return {
        entry: {
          side: 'short',
          stop,
          target,
          reasons: ['程序近似的区间上沿 VAH 附近看跌吞没', 'POC 附近不开仓'],
        },
      };
    }
    return {};
  },
};

const twoB: Strategy = {
  id: 'two_b',
  name: '2B + 吞没',
  detail: 'BTC · ETH · NVDA · 海力士 · 三星',
  source: '蛋糕爸爸 2B 与吞没教学',
  approximation: '支撑阻力用已确认的摆动高低点。止盈按 2R，这是我们补的，不是他的固定公式。',
  role: 'strategy',
  symbols: BOX,
  timeframe: '4h',
  defaultMode: 'running',
  params: { swing: 22 },
  neighbors: [],
  tunes: [{ swing: 18 }, { swing: 22 }, { swing: 26 }],
  decide(ctx) {
    const candles = ctx.candles;
    const i = candles.length - 1;
    const swing = ctx.params.swing ?? 22;
    if (i < Math.max(25, swing + 3) || expanding(candles)) return {};
    const c = candles[i];
    const prev = candles[i - 1];
    if (ctx.position) {
      const since = candles.filter((bar) => bar.t >= ctx.position!.openedAt);
      if (ctx.position.side === 'long' && c.c < ctx.position.entry) {
        const broken = since.length > 3 && c.c < Math.min(...since.slice(0, -1).map((bar) => bar.l));
        if (broken) return { exit: { reason: '结构破坏' } };
      }
      if (ctx.position.side === 'short' && c.c > ctx.position.entry) {
        const broken = since.length > 3 && c.c > Math.max(...since.slice(0, -1).map((bar) => bar.h));
        if (broken) return { exit: { reason: '结构破坏' } };
      }
      return {};
    }
    const look = candles.slice(i - swing, i - 2);
    const swingLow = Math.min(...look.map((bar) => bar.l));
    const swingHigh = Math.max(...look.map((bar) => bar.h));
    const piercedLow = Math.min(c.l, prev.l);
    const piercedHigh = Math.max(c.h, prev.h);
    const fastDown = piercedLow < swingLow && c.c > swingLow && prev.l < swingLow;
    const fastUp = piercedHigh > swingHigh && c.c < swingHigh && prev.h > swingHigh;
    if (fastDown && bullishEngulf(prev, c)) {
      const stop = piercedLow - Math.abs(c.c - piercedLow) * 0.05;
      const risk = c.c - stop;
      return {
        entry: {
          side: 'long',
          stop,
          target: c.c + 2 * risk,
          reasons: ['摆动低点被快速刺破后收回', '看涨吞没，实体连同影线包住前一根'],
        },
      };
    }
    if (fastUp && bearishEngulf(prev, c)) {
      const stop = piercedHigh + Math.abs(piercedHigh - c.c) * 0.05;
      const risk = stop - c.c;
      return {
        entry: {
          side: 'short',
          stop,
          target: c.c - 2 * risk,
          reasons: ['摆动高点被快速刺破后收回', '看跌吞没，实体连同影线包住前一根'],
        },
      };
    }
    return {};
  },
};

const rule123: Strategy = {
  id: 'rule_123',
  name: '123 反转',
  detail: 'BTC · ETH · NVDA · 海力士 · 三星',
  source: '蛋糕爸爸对道氏 123 的教学',
  approximation: '趋势线用最近两个摆动点连线，不是手画的三点一线。',
  role: 'strategy',
  symbols: BOX,
  timeframe: '4h',
  defaultMode: 'running',
  params: { reward: 2 },
  neighbors: [],
  tunes: [{ reward: 1.5 }, { reward: 2 }, { reward: 2.5 }],
  decide(ctx) {
    if (expanding(ctx.candles)) return {};
    if (ctx.position) return {};
    const reward = ctx.params.reward ?? 2;
    const short = trendlineShortSetup(ctx.candles);
    const shortAlready = ctx.candles.length > 41 && trendlineShortSetup(ctx.candles, ctx.candles.length - 2);
    if (short && !shortAlready) {
      const c = ctx.candles[ctx.candles.length - 1].c;
      const risk = short.stop - c;
      if (risk > 0) {
        return {
          entry: {
            side: 'short',
            stop: short.stop,
            target: c - reward * risk,
            reasons: ['摆动上升趋势线被跌破', '反弹没有创新高，并跌破这段回撤低点'],
          },
        };
      }
    }
    const long = trendlineLongSetup(ctx.candles);
    const longAlready = ctx.candles.length > 41 && trendlineLongSetup(ctx.candles, ctx.candles.length - 2);
    if (long && !longAlready) {
      const c = ctx.candles[ctx.candles.length - 1].c;
      const risk = c - long.stop;
      if (risk > 0) {
        return {
          entry: {
            side: 'long',
            stop: long.stop,
            target: c + reward * risk,
            reasons: ['摆动下降趋势线被升破', '回撤没有创新低，并升破这段反弹高点'],
          },
        };
      }
    }
    return {};
  },
};

const fundingFilter: Strategy = {
  id: 'funding_filter',
  name: '资金费率过滤',
  detail: '不单独开仓，挡在所有策略前面',
  source: '提阿非罗：费率为负时不追空、适合分批买现货。合约过滤是我们的改编。',
  approximation: '极值用单次资金费率 ±0.05%。这是程序阈值，不是他给出的固定数字。没有费率的合约不过滤。',
  role: 'filter',
  symbols: CORE,
  timeframe: '1h',
  defaultMode: 'running',
  params: {},
  neighbors: [],
  tunes: [],
  decide() {
    return {};
  },
};

const breakout40: Strategy = {
  id: 'breakout_40d',
  name: '40 日突破',
  detail: 'BTC · ETH 日线',
  source: '公开规则：收盘突破前 40 日高点且在 SMA100 之上，止损为 3×ATR',
  approximation: '只做多。跟踪止损在收盘判断，下一根开盘成交。未使用对方公布的收益数字。',
  role: 'strategy',
  symbols: CORE,
  timeframe: '1d',
  defaultMode: 'running',
  params: { lookback: 40, atrMult: 3 },
  neighbors: [],
  tunes: [{ lookback: 36 }, { lookback: 40 }, { lookback: 44 }, { atrMult: 2.5 }, { atrMult: 3 }, { atrMult: 3.5 }],
  decide(ctx) {
    const candles = ctx.candles;
    const i = candles.length - 1;
    if (i < 100) return {};
    const lookback = ctx.params.lookback ?? 40;
    const atrMult = ctx.params.atrMult ?? 3;
    const c = candles[i];
    const a = atr(candles, 14, i);
    if (a == null || a <= 0) return {};
    if (ctx.position?.side === 'long') {
      const since = candles.filter((bar) => bar.t >= ctx.position!.openedAt);
      const peak = Math.max(ctx.position.entry, ...since.map((bar) => bar.c));
      if (c.c < peak - atrMult * a) return { exit: { reason: `${atrMult}×ATR 跟踪止损` } };
      return {};
    }
    if (ctx.position) return {};
    const priorHigh = Math.max(...candles.slice(i - lookback, i).map((bar) => bar.h));
    const ma = sma(closesOf(candles), 100, i);
    if (ma != null && c.c > priorHigh && c.c > ma) {
      return {
        entry: {
          side: 'long',
          stop: c.c - atrMult * a,
          target: c.c + 2 * atrMult * a,
          reasons: ['收盘高于前 40 日最高价', '收盘在 SMA100 之上'],
        },
      };
    }
    return {};
  },
};

const breakout1h: Strategy = {
  id: 'breakout_1h',
  name: '1 小时趋势突破',
  detail: 'BTC · ETH',
  source: '公开的 1 小时多空突破规则：MA72 / MA240 定方向，突破近 36 小时极值',
  approximation: '未使用持仓量。10 日极值用收盘靠近 240 根高点或低点来近似。',
  role: 'strategy',
  symbols: CORE,
  timeframe: '1h',
  defaultMode: 'running',
  params: { hours: 36, atrMult: 3 },
  neighbors: [],
  tunes: [{ hours: 30 }, { hours: 36 }, { hours: 42 }, { atrMult: 2.5 }, { atrMult: 3 }, { atrMult: 3.5 }],
  decide(ctx) {
    const candles = ctx.candles;
    const i = candles.length - 1;
    if (i < 240) return {};
    const hours = ctx.params.hours ?? 36;
    const atrMult = ctx.params.atrMult ?? 3;
    const closes = closesOf(candles);
    const ma72 = sma(closes, 72, i);
    const ma240 = sma(closes, 240, i);
    const a = atr(candles, 14, i);
    if (ma72 == null || ma240 == null || a == null) return {};
    const c = candles[i];
    if (ctx.position?.side === 'long' && (c.c < ma72 || ma72 < ma240)) return { exit: { reason: '短均线失守' } };
    if (ctx.position?.side === 'short' && (c.c > ma72 || ma72 > ma240)) return { exit: { reason: '短均线失守' } };
    if (ctx.position) return {};
    const hi36 = Math.max(...candles.slice(i - hours, i).map((bar) => bar.h));
    const lo36 = Math.min(...candles.slice(i - hours, i).map((bar) => bar.l));
    const hi10 = Math.max(...candles.slice(i - 240, i).map((bar) => bar.h));
    const lo10 = Math.min(...candles.slice(i - 240, i).map((bar) => bar.l));
    let vol = 0;
    for (let j = i - 20; j < i; j++) vol += candles[j].v;
    const volOk = c.v > (vol / 20) * 1.2;
    if (!volOk) return {};
    if (ma72 > ma240 && c.c > ma72 && c.c > hi36 && c.c >= hi10 * 0.99) {
      return {
        entry: {
          side: 'long',
          stop: c.c - atrMult * a,
          target: c.c + 2 * atrMult * a,
          reasons: ['MA72 在 MA240 之上', '放量收盘突破近 36 小时高点，并靠近约 10 日高点'],
        },
      };
    }
    if (ma72 < ma240 && c.c < ma72 && c.c < lo36 && c.c <= lo10 * 1.01) {
      return {
        entry: {
          side: 'short',
          stop: c.c + atrMult * a,
          target: c.c - 2 * atrMult * a,
          reasons: ['MA72 在 MA240 之下', '放量收盘跌破近 36 小时低点，并靠近约 10 日低点'],
        },
      };
    }
    return {};
  },
};

const laoemo: Strategy = {
  id: 'laoemo_trend',
  name: '老恶魔中线趋势',
  detail: 'BTC · ETH',
  source: '老恶魔第 7 实盘的公开整理：主流币、日线和 4 小时定方向、顺势拿住',
  approximation: '入场用日线 EMA20 和 4 小时突破近 18 根高点。这不是他的原话，成交记录还原不出具体形态。不加仓阈值没有编。',
  role: 'strategy',
  symbols: CORE,
  timeframe: '4h',
  defaultMode: 'running',
  params: { breakBars: 18 },
  neighbors: [],
  tunes: [{ breakBars: 14 }, { breakBars: 18 }, { breakBars: 22 }],
  decide(ctx) {
    const candles = ctx.candles;
    const i = candles.length - 1;
    const breakBars = ctx.params.breakBars ?? 18;
    if (i < Math.max(20 * 6, breakBars + 2)) return {};
    const daily = aggregate(candles, TF_MS['1d']);
    if (daily.length < 22) return {};
    const dCloses = closesOf(daily);
    const dEma = ema(dCloses, 20);
    const dLast = dEma.length - 1;
    const h4 = ema(closesOf(candles), 20);
    const c = candles[i];
    const dailyUp = daily[dLast].c > dEma[dLast] && dEma[dLast] > dEma[dLast - 3];
    const dailyDown = daily[dLast].c < dEma[dLast] && dEma[dLast] < dEma[dLast - 3];
    if (ctx.position?.side === 'long' && !dailyUp) return { exit: { reason: '日线方向不再向上' } };
    if (ctx.position?.side === 'short' && !dailyDown) return { exit: { reason: '日线方向不再向下' } };
    if (ctx.position) return {};
    const prior = candles.slice(i - breakBars, i);
    const priorHigh = Math.max(...prior.map((bar) => bar.h));
    const priorLow = Math.min(...prior.map((bar) => bar.l));
    if (dailyUp && c.c > h4[i] && c.c > priorHigh) {
      const stop = priorLow;
      const risk = c.c - stop;
      if (risk > 0) {
        return {
          entry: {
            side: 'long',
            stop,
            target: c.c + 3 * risk,
            reasons: ['日线收在 EMA20 上且均线向上', '4 小时收盘突破近 18 根高点'],
          },
        };
      }
    }
    if (dailyDown && c.c < h4[i] && c.c < priorLow) {
      const stop = priorHigh;
      const risk = stop - c.c;
      if (risk > 0) {
        return {
          entry: {
            side: 'short',
            stop,
            target: c.c - 3 * risk,
            reasons: ['日线收在 EMA20 下且均线向下', '4 小时收盘跌破近 18 根低点'],
          },
        };
      }
    }
    return {};
  },
};

/** 写死在跑回测之前。装进软件的是中间这一档，不事后改成赚钱的那档。 */
export const M1_PRESETS = [
  { bars: 10, stopBps: 15, targetBps: 25 },
  { bars: 15, stopBps: 20, targetBps: 30 },
  { bars: 30, stopBps: 25, targetBps: 40 },
] as const;
export const M1_SHIPPED = 1;
export const M1_FEE = 0.0004;
export const M1_SLIPPAGE = 0.0002;
/**
 * 2026-12-13 的公开行情里，正在交易的 U 本位永续有 522 个。
 * 留下 24 小时成交额至少 1 亿 USDT、且当时买卖价差不超过 0.02% 的合约。
 * 价差宽于假设滑点的不收。慢策略的合约名单不改。
 */
export const M1_SYMBOLS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'ZECUSDT',
  'BTWUSDT',
  'ATUSDT',
  'XRPUSDT',
  'HYPEUSDT',
  'EVAAUSDT',
  'BNBUSDT',
  '1000PEPEUSDT',
  'ENAUSDT',
] as const;

const m1Break: Strategy = {
  id: 'm1_break',
  name: '1 分钟高低突破',
  detail: 'U 本位 · 1 分钟 · 收盘突破',
  source: '原有 12 个合约，采用模拟盘费用设置。历史开发窗口扣费后为负。',
  approximation: '收盘突破前 15 根 1 分钟最高或最低价，下一笔有效盘口模拟成交。止损 20 bp，止盈 30 bp。默认观察，可手动启动。与已淘汰的放量突破不同，本规则不使用成交量放大条件。',
  role: 'strategy',
  symbols: [...M1_SYMBOLS],
  timeframe: '1m',
  defaultMode: 'observe',
  params: { ...M1_PRESETS[M1_SHIPPED] },
  neighbors: [],
  tunes: [],
  decide(ctx) {
    const bars = Math.round(ctx.params.bars ?? M1_PRESETS[M1_SHIPPED].bars);
    const stopBps = ctx.params.stopBps ?? M1_PRESETS[M1_SHIPPED].stopBps;
    const targetBps = ctx.params.targetBps ?? M1_PRESETS[M1_SHIPPED].targetBps;
    const candles = ctx.candles;
    const i = candles.length - 1;
    if (i < bars || ctx.position) return {};
    const prior = candles.slice(i - bars, i);
    const hi = Math.max(...prior.map((bar) => bar.h));
    const lo = Math.min(...prior.map((bar) => bar.l));
    const c = candles[i];
    const stopFrac = stopBps / 10_000;
    const targetFrac = targetBps / 10_000;
    if (c.c > hi) {
      return {
        entry: {
          side: 'long',
          stop: c.c * (1 - stopFrac),
          target: c.c * (1 + targetFrac),
          reasons: [`1 分钟收盘突破前 ${bars} 根最高价`, `止损 ${stopBps} bp，止盈 ${targetBps} bp`],
        },
      };
    }
    if (c.c < lo) {
      return {
        entry: {
          side: 'short',
          stop: c.c * (1 + stopFrac),
          target: c.c * (1 - targetFrac),
          reasons: [`1 分钟收盘跌破前 ${bars} 根最低价`, `止损 ${stopBps} bp，止盈 ${targetBps} bp`],
        },
      };
    }
    return {};
  },
};

const pulse: Strategy = {
  id: PULSE, name: '秒级盘口回归', detail: '美股 · BTC / ETH · 韩股 · 250 ms',
  source: '基于买一卖一价量的模拟实验。没有历史盘口回测。',
  approximation: '每个合约最快 250 ms 采样一次。中间价低于此前 30 秒样本均值且买卖量差占比上穿 +20% 时做多，高于均值且下穿 −20% 时做空。偏离须超过双边吃单费、滑点和当前价差，等下一笔有效盘口复核。回到信号均值止盈，反向等距止损，到 30 秒后首个有效报价退出。断线时无法保证准时退出。',
  role: 'strategy', symbols: [...PULSE_SYMBOLS], timeframe: '1m', defaultMode: 'observe',
  params: {}, neighbors: [], decide: () => ({}), // Only the book handler supplies signals.
};

export const STRATEGIES: Strategy[] = [pulse, rangeVa, twoB, rule123, fundingFilter, breakout40, breakout1h, laoemo, m1Break, ...SHORT_RULES];

const imported: Strategy[] = [];

export function replaceImported(list: Strategy[]) {
  imported.splice(0, imported.length, ...list);
}

export function everyStrategy(): Strategy[] {
  return [...STRATEGIES, ...imported];
}

export function strategyById(id: string): Strategy | undefined {
  return STRATEGIES.find((s) => s.id === id) || imported.find((s) => s.id === id);
}

export function withParams(strategy: Strategy, patch: Record<string, number>): Strategy {
  return { ...strategy, params: { ...strategy.params, ...patch } };
}
