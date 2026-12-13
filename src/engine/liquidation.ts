import type { Side } from './types';

export interface PaperLiqInput {
  side: Side;
  entry: number;
  qty: number;
  margin: number;
}

/**
 * 模拟逐仓强平价：浮亏把这笔锁定的保证金打穿、仓位权益变成 0 的价格。
 * 多：entry − margin / qty。空：entry + margin / qty。
 * 不含维持保证金，不含强平手续费。多单算出来不大于 0 时，表示 1 倍附近打不穿，返回 null。
 */
export function paperLiquidation(pos: PaperLiqInput): number | null {
  if (!(pos.entry > 0) || !(pos.qty > 0) || !(pos.margin >= 0) || !Number.isFinite(pos.margin)) return null;
  const px = pos.side === 'long' ? pos.entry - pos.margin / pos.qty : pos.entry + pos.margin / pos.qty;
  if (!Number.isFinite(px) || px <= 0) return null;
  return px;
}

/** 标记价还要逆向走多少比例才到估算强平价。已经穿过去则是负数。 */
export function liquidationDistance(side: Side, mark: number, liq: number | null): number | null {
  if (liq == null || !(mark > 0)) return null;
  const dist = side === 'long' ? (mark - liq) / mark : (liq - mark) / mark;
  return Number.isFinite(dist) ? dist : null;
}

/** 剩余逐仓保证金 / 标记名义价值。(保证金 + 浮盈亏) / (数量 × 标记价)。 */
export function marginRatio(margin: number, upnl: number, qty: number, mark: number): number | null {
  const notional = qty * mark;
  if (!(notional > 0) || !Number.isFinite(margin) || !Number.isFinite(upnl)) return null;
  return (margin + upnl) / notional;
}
