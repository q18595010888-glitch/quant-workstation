import { floorToStep } from './format';
import type { Side } from './types';

/**
 * 新软件的仓位规则。旧的 5 仓、10U、20U、10x/7x/5x 不再使用。
 * 单笔默认亏权益的 0.5%。同向相关仓位合计不超过这个数的 2 倍。
 * 策略不能改这些比例。
 */
export const RISK = Object.freeze({
  riskFraction: 0.005,
  corrMultiple: 2,
  /** 我们写成程序用的极值，不是提阿非罗口播的固定数字。 */
  extremeFunding: 0.0005,
  corrLevel: 0.8,
});

export interface RiskPosition {
  symbol: string;
  side: Side;
  plannedLoss: number;
  unrealized: number;
}

export interface RiskDecision {
  ok: boolean;
  reasons: string[];
}

const NAMED_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['BTCUSDT', 'ETHUSDT'],
  ['SKHYNIXUSDT', 'SAMSUNGUSDT'],
];

export function singleTradeCap(equity: number, fraction: number = RISK.riskFraction): number {
  if (!(equity > 0)) return 0;
  return equity * fraction;
}

/** 杠杆只为放下已经算好的数量，并且不超过合约上限。 */
export function leverageForSize(notional: number, available: number, contractMax: number): number {
  const cap = Number.isFinite(contractMax) && contractMax >= 1 ? Math.floor(contractMax) : 1;
  if (!(notional > 0)) return 1;
  const cash = available > 0 ? available : notional;
  const needed = Math.max(1, Math.ceil(notional / cash - 1e-9));
  return Math.min(cap, needed);
}

export function sameDirectionCorrelated(
  a: string,
  b: string,
  sideA: Side,
  sideB: Side,
  corr: (x: string, y: string) => number | null,
): boolean {
  if (sideA !== sideB) return false;
  if (a === b) return true;
  if (NAMED_PAIRS.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) return true;
  const c = corr(a, b);
  return c != null && !Number.isNaN(c) && c >= RISK.corrLevel;
}

/** 极度负费率不新开空，极度正费率不新开多。费率未知则不拦。 */
export function fundingBlock(side: Side, rate: number | null | undefined): string | null {
  if (rate == null || Number.isNaN(rate)) return null;
  if (side === 'short' && rate <= -RISK.extremeFunding) return '资金费率极负，不新开空';
  if (side === 'long' && rate >= RISK.extremeFunding) return '资金费率极正，不新开多';
  return null;
}

export function evaluateRisk(input: {
  symbol: string;
  side: Side;
  plannedLoss: number;
  equity: number;
  positions: RiskPosition[];
  pauseNew: boolean;
  corr: (a: string, b: string) => number | null;
  adding?: boolean;
  hedgeMode?: boolean;
  immediateReverse?: boolean;
  fundingRate?: number | null;
}): RiskDecision {
  const reasons: string[] = [];
  const cap = singleTradeCap(input.equity);
  const { symbol, side, plannedLoss, positions, pauseNew, corr } = input;
  if (pauseNew) reasons.push('已暂停开新仓');
  const lossOk = Number.isFinite(plannedLoss) && plannedLoss > 0;
  if (!lossOk) reasons.push('止损无效，无法计算计划损失');
  const loss = lossOk ? plannedLoss : 0;
  if (lossOk && loss > cap + 1e-6) {
    reasons.push(`单笔计划损失 ${loss.toFixed(2)} U，上限 ${cap.toFixed(2)} U（权益的 0.5%）`);
  }
  const same = positions.find((p) => p.symbol === symbol && p.side === side);
  const opposite = positions.find((p) => p.symbol === symbol && p.side !== side);
  if (opposite && !input.hedgeMode) reasons.push('已有反向持仓，先平掉再等新的信号');
  if (input.adding || same) {
    if (same && same.unrealized < 0) reasons.push('浮亏不加仓');
  }
  if (input.immediateReverse) reasons.push('止盈之后不立刻反手');
  const blocked = fundingBlock(side, input.fundingRate);
  if (blocked) reasons.push(blocked);
  const cluster = positions.filter((p) => sameDirectionCorrelated(symbol, p.symbol, side, p.side, corr));
  const corrSum = cluster.reduce((s, p) => s + p.plannedLoss, 0) + loss;
  const corrCap = cap * RISK.corrMultiple;
  if (cluster.length > 0 && corrSum > corrCap + 1e-6) {
    reasons.push(
      `同向相关仓位合计计划损失将达 ${corrSum.toFixed(2)} U，上限 ${corrCap.toFixed(2)} U（单笔的 ${RISK.corrMultiple} 倍）`,
    );
  }
  return { ok: reasons.length === 0, reasons };
}

export function orderSize(args: {
  equity: number;
  entry: number;
  stop: number;
  available: number;
  contractMax: number;
  step: number;
  minQty: number;
  fraction?: number;
  leverageMin?: number;
  leverageMax?: number;
  maxMargin?: number;
}): { qty: number; plannedLoss: number; leverage: number; margin: number; notional: number } | null {
  const dist = Math.abs(args.entry - args.stop);
  const risk = singleTradeCap(args.equity, args.fraction);
  if (!(dist > 0) || !(risk > 0) || !(args.entry > 0)) return null;
  const contractMax = Number.isFinite(args.contractMax) && args.contractMax >= 1 ? Math.floor(args.contractMax) : 1;
  const levHi = Math.max(1, Math.min(contractMax, Math.floor(args.leverageMax ?? contractMax)));
  const levLo = Math.min(levHi, Math.max(1, Math.floor(args.leverageMin ?? 1)));
  const maxMargin = args.maxMargin != null && args.maxMargin >= 0 ? args.maxMargin : Number.POSITIVE_INFINITY;
  let qty = floorToStep(risk / dist, args.step);
  const pack = (q: number, lev: number) => {
    const notional = q * args.entry;
    const margin = lev > 0 ? notional / lev : notional;
    return { qty: q, plannedLoss: q * dist, leverage: lev, margin, notional };
  };
  const chooseLev = (q: number) => {
    const needed = leverageForSize(q * args.entry, args.available, levHi);
    return Math.min(levHi, Math.max(levLo, needed));
  };
  let lev = chooseLev(qty);
  let sized = pack(qty, lev);
  if (sized.margin > maxMargin + 1e-6) {
    qty = floorToStep((maxMargin * lev) / args.entry, args.step);
    sized = pack(qty, chooseLev(qty));
    lev = sized.leverage;
  }
  while (qty >= args.minQty && sized.margin > args.available + 1e-6 && lev < levHi) {
    lev += 1;
    sized = pack(qty, lev);
  }
  while (qty >= args.minQty && (sized.margin > args.available + 1e-6 || sized.margin > maxMargin + 1e-6)) {
    qty = floorToStep(qty - args.step, args.step);
    if (!(qty > 0)) break;
    lev = chooseLev(qty);
    sized = pack(qty, lev);
  }
  if (!(qty >= args.minQty) || sized.margin > args.available + 1e-6 || sized.margin > maxMargin + 1e-6) return null;
  if (sized.leverage < levLo || sized.leverage > levHi) return null;
  return sized;
}
