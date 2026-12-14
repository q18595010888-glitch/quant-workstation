export type Side = 'long' | 'short';
export type Group = 'crypto' | 'us' | 'kr';
export type Timeframe = '1m' | '15m' | '1h' | '4h' | '1d';
export type OrderType = 'limit' | 'market' | 'stop';
export type OrderStatus = 'submitted' | 'open' | 'partial' | 'filled' | 'canceled' | 'rejected';
export type StrategyMode = 'observe' | 'running' | 'research';
export type LogTag = 'SCAN' | 'SIGNAL' | 'RISK' | 'ORDER';
export type ViewId = 'suite' | 'research' | 'overview' | 'chart' | 'lab' | 'review' | 'trade' | 'risk' | 'settings';
export type DataSource = 'loading' | 'snapshot' | 'live';

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  /** 主动买入的基础币数量。缺了这个字段时，依赖它的规则不开仓。 */
  tb?: number;
}

export interface SymbolSpec {
  symbol: string;
  base: string;
  group: Group;
  underlyingType: string;
  contractType: string;
  pricePrecision: number;
  quantityPrecision: number;
  tickSize: number;
  stepSize: number;
  minQty: number;
  minNotional: number;
  maxLeverage: number;
}

export interface Ticker {
  symbol: string;
  last: number;
  changePct: number;
  high: number;
  low: number;
  quoteVolume: number;
}

export interface DepthLevel {
  price: number;
  qty: number;
}

export interface DepthBook {
  bids: DepthLevel[];
  asks: DepthLevel[];
  ts: number;
}

export interface FundingPoint {
  markPrice?: number;
  t: number;
  rate: number;
}

export interface FundingHistory {
  lots: { from: number; qty: number }[];
  paid: number[];
  legacyUntil?: number;
}

export interface Position {
  settlement?: FundingHistory;
  id: string;
  symbol: string;
  side: Side;
  qty: number;
  entry: number;
  stop: number;
  target: number;
  leverage: number;
  margin: number;
  plannedLoss: number;
  strategyId: string | null;
  openedAt: number;
  signalAt: number;
  entryFee: number;
  funding: number;
  slippage: number;
  reasons: string[];
  example: boolean;
  /** 已经结算过的资金费时点，避免重复扣。 */
  fundingAppliedUntil?: number;
  /** 开仓时的止损距离，加仓减仓用它衡量盈亏，不随止损上移改变。 */
  riskDistance?: number;
  baseQty?: number;
  added?: boolean;
  reduced?: boolean;
}

export interface PaperOrder {
  id: string;
  clientId: string;
  symbol: string;
  side: Side;
  action: 'open' | 'close';
  type: OrderType;
  qty: number;
  price: number | null;
  stop: number;
  target: number;
  status: OrderStatus;
  createdAt: number;
  updatedAt: number;
  filledQty: number;
  fillPrice: number | null;
  reason: string;
  strategyId: string | null;
  fok: boolean;
}

export interface ClosedTrade {
  settlement?: FundingHistory;
  id: string;
  source: 'paper' | 'backtest';
  strategyId: string;
  symbol: string;
  side: Side;
  qty: number;
  entry: number;
  exit: number;
  stop: number;
  target: number;
  signalAt: number;
  openedAt: number;
  closedAt: number;
  fee: number;
  funding: number;
  slippage: number;
  pnl: number;
  plannedLoss: number;
  exitReason: string;
  reasons: string[];
  example: boolean;
}

export interface LogLine {
  id: string;
  t: number;
  tag: LogTag;
  text: string;
}

export interface AuditRow {
  id: string;
  t: number;
  symbol: string;
  event: string;
  result: string;
  reason: string;
  ms: number | null;
}

export interface EquityPoint {
  t: number;
  v: number;
}

export interface PaperAccount {
  wallet: number;
  positions: Position[];
  orders: PaperOrder[];
  trades: ClosedTrade[];
  equity: EquityPoint[];
  createdAt: number;
  example: boolean;
}

export interface DraftOrder {
  symbol: string;
  side: Side;
  type: OrderType;
  price: number | null;
  trigger: number | null;
  qty: number;
  stop: number;
  target: number;
  fok: boolean;
  strategyId: string | null;
  autoQty: boolean;
  /** 浮盈加仓。风控仍会拒绝浮亏加仓。 */
  scale?: 'add';
  /** 策略信号的依据。手动单可以不填。 */
  reasons?: string[];
  /** 信号确认时间。不填就用成交时间。 */
  signalAt?: number;
}
