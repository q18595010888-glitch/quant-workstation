export const POSITION_COLUMN_IDS = [
  'symbol',
  'strategy',
  'side',
  'leverage',
  'qty',
  'entry',
  'mark',
  'notional',
  'margin',
  'marginRatio',
  'stop',
  'target',
  'liq',
  'liqDist',
  'planned',
  'upnl',
  'funding',
  'opened',
] as const;

export type PositionColumnId = (typeof POSITION_COLUMN_IDS)[number];

export const DEFAULT_POSITION_COLUMNS: PositionColumnId[] = [
  'symbol',
  'strategy',
  'side',
  'leverage',
  'qty',
  'entry',
  'mark',
  'stop',
  'planned',
  'upnl',
];

export const POSITION_COLUMN_LABEL: Record<PositionColumnId, string> = {
  symbol: '合约',
  strategy: '策略',
  side: '方向',
  leverage: '杠杆',
  qty: '数量',
  entry: '开仓价',
  mark: '标记价',
  notional: '名义价值',
  margin: '保证金',
  marginRatio: '保证金占比',
  stop: '止损',
  target: '止盈',
  liq: '强平价格',
  liqDist: '距强平',
  planned: '计划损失',
  upnl: '浮盈亏',
  funding: '资金费',
  opened: '开仓时间',
};

const LOCKED = new Set<PositionColumnId>(['symbol']);

export function columnLocked(id: PositionColumnId): boolean {
  return LOCKED.has(id);
}

/** 只保留认识的列，合约始终显示，顺序固定。缺省时用现在这九列。 */
export function sanitizePositionColumns(raw: unknown): PositionColumnId[] {
  if (!Array.isArray(raw)) return [...DEFAULT_POSITION_COLUMNS];
  const chosen = new Set<string>();
  for (const id of raw) if (typeof id === 'string') chosen.add(id);
  chosen.add('symbol');
  return POSITION_COLUMN_IDS.filter((id) => chosen.has(id));
}
