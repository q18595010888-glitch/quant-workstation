import { PULSE, HOLD_MS } from './pulse';
import {
  DEFAULT_SLIPPAGE,
  MAKER_FEE,
  STARTING_WALLET,
  TAKER_FEE,
  floorToStep,
  roundToTick,
  uid,
} from './format';
import { evaluateRisk, orderSize, type RiskDecision, type RiskPosition } from './risk';
import type {
  AuditRow,
  ClosedTrade,
  DepthBook,
  DraftOrder,
  LogLine,
  PaperAccount,
  PaperOrder,
  Position,
  Side,
  SymbolSpec,
} from './types';

export interface MarketSnap {
  last: number;
  bid: number | null;
  ask: number | null;
  depth?: DepthBook;
  bidQty: number;
  askQty: number;
  now: number;
}

export interface PaperEnv {
  hedgeMode?: boolean;
  positionId?: string;
  spec: SymbolSpec;
  snap: MarketSnap;
  pauseNew: boolean;
  corr: (a: string, b: string) => number | null;
  slippage: number;
  equity?: number;
  fundingRate?: number | null;
  immediateReverse?: boolean;
  leverageMin?: number;
  leverageMax?: number;
  maxMargin?: number;
  takerFee?: number;
}

export interface Quote {
  fill: number;
  qty: number;
  leverage: number;
  plannedLoss: number;
  notional: number;
  fee: number;
  margin: number;
  stopDistance: number;
  maker: boolean;
  decision: RiskDecision;
}

export interface PaperEffect {
  account: PaperAccount;
  logs: LogLine[];
  audit: AuditRow[];
  ok: boolean;
  message: string;
}

export function withPaperCapital(account: PaperAccount, capital: number): PaperAccount {
  return {
    ...account,
    wallet: capital,
    positions: account.positions,
    trades: account.trades,
    orders: account.orders,
  };
}

export function freshAccount(now = Date.now()): PaperAccount {
  return {
    wallet: STARTING_WALLET,
    positions: [],
    orders: [],
    trades: [],
    equity: [{ t: now, v: STARTING_WALLET }],
    createdAt: now,
    example: false,
  };
}

export function snapFrom(last: number, depth: DepthBook | null, now = Date.now()): MarketSnap {
  const bid = depth?.bids[0]?.price ?? null;
  const ask = depth?.asks[0]?.price ?? null;
  const bidQty = depth?.bids.reduce((s, l) => s + l.qty, 0) ?? 0;
  const askQty = depth?.asks.reduce((s, l) => s + l.qty, 0) ?? 0;
  return { last, bid, ask, bidQty, askQty, now, depth: depth ?? undefined };
}

function executable(draft: DraftOrder, snap: MarketSnap, requested: number) {
  const buy = draft.side === 'long';
  const limit = draft.type === 'limit' ? draft.price : null;
  const levels = buy ? snap.depth?.asks : snap.depth?.bids;
  const best = buy ? snap.ask : snap.bid;
  const fallback = [{ price: best ?? snap.last, qty: buy ? snap.askQty : snap.bidQty }];
  let value = 0, qty = 0;
  for (const level of levels ?? fallback) {
    if (limit != null && (buy ? level.price > limit : level.price < limit)) break;
    if (!(level.price > 0 && level.qty > 0)) continue;
    const take = Math.min(requested - qty, level.qty);
    value += take * level.price;
    qty += take;
    if (qty >= requested) break;
  }
  return { qty, price: qty ? value / qty : 0 };
}

function plannedFill(draft: DraftOrder, env: PaperEnv): { price: number; maker: boolean } {
  const { snap, slippage } = env;
  const last = snap.last;
  if (draft.type === 'market') {
    const raw = draft.side === 'long' ? snap.ask ?? last : snap.bid ?? last;
    const price = draft.side === 'long' ? raw * (1 + slippage) : raw * (1 - slippage);
    return { price, maker: false };
  }
  if (draft.type === 'limit') {
    const limit = draft.price ?? last;
    const crossed = draft.side === 'long' ? snap.ask != null && limit >= snap.ask : snap.bid != null && limit <= snap.bid;
    if (crossed) {
      const raw = draft.side === 'long' ? snap.ask! : snap.bid!;
      return { price: raw, maker: false };
    }
    return { price: limit, maker: true };
  }
  const trigger = draft.trigger ?? draft.price ?? last;
  const price = draft.side === 'long' ? trigger * (1 + slippage) : trigger * (1 - slippage);
  return { price, maker: false };
}

function accountEquity(account: PaperAccount, env: PaperEnv): number {
  if (env.equity != null) return Number.isFinite(env.equity) ? env.equity : 0;
  return account.wallet + account.positions.reduce((s, p) => s + p.margin, 0);
}

function riskPositions(account: PaperAccount, mark: number): RiskPosition[] {
  return account.positions.map((p) => ({
    symbol: p.symbol,
    side: p.side,
    plannedLoss: p.plannedLoss,
    unrealized: (p.side === 'long' ? mark - p.entry : p.entry - mark) * p.qty,
  }));
}

export function quoteOrder(account: PaperAccount, draft: DraftOrder, env: PaperEnv): Quote {
  const est = plannedFill(draft, env);
  let fill = roundToTick(est.price, env.spec.tickSize);
  const dist = Math.abs(fill - draft.stop);
  const stopDistance = fill > 0 ? dist / fill : 0;
  const equity = accountEquity(account, env);
  const available = Math.max(0, equity - account.positions.reduce((n, p) => n + p.margin, 0));
  const same = account.positions.find((p) => p.symbol === draft.symbol && p.side === draft.side);
  let qty = draft.qty;
  let leverage = 1;
  let margin = 0;
  let notional = 0;
  let plannedLoss = 0;
  if (draft.autoQty) {
    const sized = orderSize({
      equity,
      entry: fill,
      stop: draft.stop,
      available,
      contractMax: env.spec.maxLeverage,
      step: env.spec.stepSize,
      minQty: env.spec.minQty,
      leverageMin: env.leverageMin,
      leverageMax: env.leverageMax,
      maxMargin: env.maxMargin,
    });
    if (sized) {
      qty = sized.qty;
      leverage = sized.leverage;
      margin = sized.margin;
      notional = sized.notional;
      plannedLoss = sized.plannedLoss;
    } else qty = 0;
  } else {
    qty = floorToStep(qty, env.spec.stepSize);
    notional = qty * fill;
    plannedLoss = qty * dist;
    const cap = Math.max(1, Math.min(env.spec.maxLeverage, Math.floor(env.leverageMax ?? env.spec.maxLeverage)));
    const floor = Math.min(cap, Math.max(1, Math.floor(env.leverageMin ?? 1)));
    const needed = notional > 0 ? Math.min(cap, Math.max(1, Math.ceil(notional / Math.max(available, 1)))) : 1;
    leverage = Math.min(cap, Math.max(floor, needed));
    margin = leverage > 0 ? notional / leverage : notional;
    if (env.maxMargin != null && margin > env.maxMargin + 1e-6) {
      qty = floorToStep((env.maxMargin * leverage) / Math.max(fill, 1e-12), env.spec.stepSize);
      notional = qty * fill;
      plannedLoss = qty * dist;
      margin = leverage > 0 ? notional / leverage : notional;
    }
  }
  const sweep = executable(draft, env.snap, qty);
  if (!est.maker && sweep.qty > 0 && draft.type !== 'stop') {
    const amount = floorToStep(sweep.qty, env.spec.stepSize);
    const avg = executable(draft, env.snap, amount).price;
    if (avg > 0) {
      const impact = draft.type === 'market' ? env.slippage : 0;
      fill = roundToTick(avg * (draft.side === 'long' ? 1 + impact : 1 - impact), env.spec.tickSize);
      notional = qty * fill;
      margin = notional / leverage;
      plannedLoss = qty * Math.abs(fill - draft.stop);
    }
  }
  const decision = evaluateRisk({
    symbol: draft.symbol,
    side: draft.side,
    plannedLoss,
    equity,
    positions: riskPositions(account, fill),
    pauseNew: env.pauseNew,
    corr: env.corr,
    adding: Boolean(same),
    hedgeMode: env.hedgeMode,
    immediateReverse: env.immediateReverse,
    fundingRate: env.fundingRate,
  });
  const fee = notional * (est.maker ? MAKER_FEE : (env.takerFee ?? TAKER_FEE));
  const reasons = [...decision.reasons];
  if (same && same.strategyId !== draft.strategyId) reasons.push('同向持仓属于其他策略，不能合并');
  if (!(fill > 0 && Number.isFinite(fill))) reasons.push('成交价无效');
  if (!(qty > 0)) reasons.push('数量小于最小步长');
  else if (qty < env.spec.minQty) reasons.push(`数量低于最小下单量 ${env.spec.minQty}`);
  if (notional > 0 && notional < env.spec.minNotional) reasons.push(`名义价值低于 ${env.spec.minNotional} USDT`);
  const sideOk = draft.side === 'long' ? draft.stop < fill && draft.target > fill : draft.stop > fill && draft.target < fill;
  if (!sideOk) reasons.push('止损或止盈在错误的一侧');
  if (margin + fee > available + 1e-8) reasons.push('可用余额不够支付保证金和手续费');
  if (env.maxMargin != null && margin > env.maxMargin + 1e-6) reasons.push(`单笔保证金 ${margin.toFixed(2)} U，超过上限 ${env.maxMargin.toFixed(2)} U`);
  return {
    fill,
    qty,
    leverage,
    plannedLoss,
    notional,
    fee,
    margin,
    stopDistance,
    maker: est.maker,
    decision: { ok: decision.ok && reasons.length === decision.reasons.length, reasons },
  };
}

function pushLog(logs: LogLine[], tag: LogLine['tag'], text: string, t: number) {
  logs.push({ id: uid('log'), t, tag, text });
}

function pushAudit(audit: AuditRow[], row: Omit<AuditRow, 'id'>) {
  audit.push({ ...row, id: uid('aud') });
}

export function submitPaper(account: PaperAccount, draft: DraftOrder, env: PaperEnv, clientId = uid('cid')): PaperEffect {
  const logs: LogLine[] = [];
  const audit: AuditRow[] = [];
  const t0 = env.snap.now;
  if (account.orders.some((o) => o.clientId === clientId)) {
    return { account, logs, audit, ok: false, message: '重复的客户端订单号，已忽略' };
  }
  const q = quoteOrder(account, draft, env);
  pushAudit(audit, {
    t: t0,
    symbol: draft.symbol,
    event: '风控检查',
    result: q.decision.ok ? '通过' : '拦截',
    reason: q.decision.ok ? `计划损失 ${q.plannedLoss.toFixed(2)} U，按权益的 0.5%` : q.decision.reasons[0],
    ms: 1,
  });
  if (!q.decision.ok) {
    const reason = q.decision.reasons[0] || '风控未通过';
    pushLog(logs, 'RISK', `拦截 ${draft.symbol} ${draft.side === 'long' ? '开多' : '开空'}：${reason}`, t0);
    const order = rejectedOrder(draft, clientId, reason, t0);
    return {
      account: { ...account, orders: [order, ...account.orders].slice(0, 200) },
      logs,
      audit,
      ok: false,
      message: reason,
    };
  }

  const crossed =
    draft.type === 'market' ||
    (draft.type === 'limit' &&
      (draft.side === 'long'
        ? env.snap.ask != null && (draft.price ?? 0) >= env.snap.ask
        : env.snap.bid != null && (draft.price ?? Infinity) <= env.snap.bid)) ||
    (draft.type === 'stop' &&
      (draft.side === 'long' ? env.snap.last >= (draft.trigger ?? Infinity) : env.snap.last <= (draft.trigger ?? -Infinity)));

  if (draft.fok && draft.type === 'limit') {
    const visible = executable(draft, env.snap, q.qty).qty;
    if (!crossed || visible + 1e-9 < q.qty) {
      const reason = 'FOK 未全成，已取消';
      pushLog(logs, 'ORDER', `${draft.symbol} 限价 FOK 未全成，取消，不追单`, t0);
      pushAudit(audit, { t: t0, symbol: draft.symbol, event: '提交订单', result: '未成交', reason, ms: 1 });
      const order: PaperOrder = {
        ...baseOrder(draft, clientId, t0),
        status: 'canceled',
        reason,
        qty: q.qty,
      };
      return { account: { ...account, orders: [order, ...account.orders].slice(0, 200) }, logs, audit, ok: false, message: reason };
    }
  }

  if (!crossed && draft.type !== 'market') {
    const order: PaperOrder = {
      ...baseOrder(draft, clientId, t0),
      status: 'open',
      qty: q.qty,
      price: draft.type === 'stop' ? draft.trigger : q.fill,
      reason: draft.type === 'stop' ? '等待触发' : '限价挂单',
    };
    pushLog(logs, 'ORDER', `${draft.symbol} ${draft.side === 'long' ? '开多' : '开空'} 已挂单 ${fmtPx(order.price)}`, t0);
    pushAudit(audit, { t: t0, symbol: draft.symbol, event: '提交订单', result: '已提交', reason: order.reason, ms: 1 });
    return { account: { ...account, orders: [order, ...account.orders].slice(0, 200) }, logs, audit, ok: true, message: order.reason };
  }

  return fillOpen(account, draft, env, q, clientId, logs, audit);
}

function fmtPx(n: number | null): string {
  return n == null ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: 4 });
}

function baseOrder(draft: DraftOrder, clientId: string, t: number): PaperOrder {
  return {
    id: uid('ord'),
    clientId,
    symbol: draft.symbol,
    side: draft.side,
    action: 'open',
    type: draft.type,
    qty: draft.qty,
    price: draft.price,
    stop: draft.stop,
    target: draft.target,
    status: 'submitted',
    createdAt: t,
    updatedAt: t,
    filledQty: 0,
    fillPrice: null,
    reason: '',
    strategyId: draft.strategyId,
    fok: draft.fok,
  };
}

function rejectedOrder(draft: DraftOrder, clientId: string, reason: string, t: number): PaperOrder {
  return { ...baseOrder(draft, clientId, t), status: 'rejected', reason };
}

function fillOpen(
  account: PaperAccount,
  draft: DraftOrder,
  env: PaperEnv,
  q: Quote,
  clientId: string,
  logs: LogLine[],
  audit: AuditRow[],
): PaperEffect {
  const t = env.snap.now;
  const visible = executable(draft, env.snap, q.qty).qty;
  let qty = q.qty;
  let partial = false;
  if (!q.maker && (visible > 0 || env.snap.depth) && visible + 1e-9 < qty) {
    qty = floorToStep(visible, env.spec.stepSize);
    partial = qty > 0 && qty < q.qty;
  }
  if (!(qty > 0) || qty < env.spec.minQty || qty * q.fill < env.spec.minNotional) {
    const reason = '盘口数量不足，未成交';
    pushLog(logs, 'ORDER', `${draft.symbol} ${reason}`, t);
    return {
      account: { ...account, orders: [rejectedOrder(draft, clientId, reason, t), ...account.orders].slice(0, 200) },
      logs,
      audit,
      ok: false,
      message: reason,
    };
  }
  const notional = qty * q.fill;
  const plannedLoss = qty * Math.abs(q.fill - draft.stop);
  const margin = notional / q.leverage;
  const fee = notional * (q.maker ? MAKER_FEE : (env.takerFee ?? TAKER_FEE));
  const pos: Position = {
    id: uid('pos'),
    symbol: draft.symbol,
    side: draft.side,
    qty,
    entry: q.fill,
    stop: draft.stop,
    target: draft.target,
    leverage: q.leverage,
    margin,
    plannedLoss,
    strategyId: draft.strategyId,
    openedAt: t,
    settlement: { lots: [{ from: t, qty }], paid: [] },
    signalAt: draft.signalAt ?? t,
    entryFee: fee,
    funding: 0,
    slippage: Math.abs(q.fill - env.snap.last) * qty,
    reasons: draft.reasons?.length ? draft.reasons : draft.scale === 'add' ? ['浮盈加仓'] : ['手动下单'],
    example: false,
    riskDistance: Math.abs(q.fill - draft.stop),
    baseQty: qty,
    added: false,
    reduced: false,
  };
  const order: PaperOrder = {
    ...baseOrder(draft, clientId, t),
    status: partial ? 'partial' : 'filled',
    qty: q.qty,
    filledQty: qty,
    fillPrice: q.fill,
    price: draft.type === 'market' ? null : q.fill,
    reason: partial ? '部分成交，剩余已取消' : `保护性止损已记录 ${draft.stop}`,
    updatedAt: t,
  };
  const sideText = draft.side === 'long' ? '开多' : '开空';
  pushLog(logs, 'ORDER', `${draft.symbol} ${sideText} 已成交 ${fmtPx(q.fill)}，${q.leverage}x 全仓模拟`, t);
  pushAudit(audit, { t, symbol: draft.symbol, event: '订单回报', result: partial ? '部分成交' : '已成交', reason: order.reason, ms: 1 });
  const existing = account.positions.find((p) => p.symbol === pos.symbol && p.side === pos.side);
  const positions = existing
    ? account.positions.map((p) =>
        p.id === existing.id
          ? {
              ...p,
              qty: p.qty + pos.qty,
              settlement: { ...share(p), lots: [...share(p).lots, { from: t, qty }] },
              entry: (p.entry * p.qty + pos.entry * pos.qty) / (p.qty + pos.qty),
              margin: p.margin + margin,
              plannedLoss: p.plannedLoss + plannedLoss,
              entryFee: p.entryFee + fee,
              slippage: p.slippage + pos.slippage,
              stop: pos.stop,
              target: pos.target,
              leverage: pos.leverage,
              added: p.added || draft.scale === 'add',
              baseQty: p.baseQty ?? p.qty,
              riskDistance: p.riskDistance ?? pos.riskDistance,
            }
          : p,
      )
    : [...account.positions, pos];
  const next: PaperAccount = {
    ...account,
    example: false,
    wallet: account.wallet - margin - fee,
    positions,
    orders: [order, ...account.orders].slice(0, 200),
  };
  return { account: markEquity(next, t), logs, audit, ok: true, message: partial ? '部分成交' : '已成交' };
}

function selectPosition(account: PaperAccount, symbol: string, id?: string) {
  const matches = account.positions.filter(p => p.symbol === symbol && (!id || p.id === id));
  return matches.length === 1 ? matches[0] : undefined;
}

function share(pos: Position, fraction = 1) {
  const history = pos.settlement ?? {
    lots: [{ from: pos.openedAt, qty: pos.qty }], paid: [], legacyUntil: pos.fundingAppliedUntil,
  };
  return { ...history, lots: history.lots.map(lot => ({ ...lot, qty: lot.qty * fraction })) };
}

export function closePosition(account: PaperAccount, symbol: string, env: PaperEnv, reason = '手动平仓'): PaperEffect {
  const logs: LogLine[] = [];
  const audit: AuditRow[] = [];
  const pos = selectPosition(account, symbol, env.positionId);
  if (!pos) return { account, logs, audit, ok: false, message: '没有这个持仓' };
  const raw = pos.side === 'long' ? env.snap.bid ?? env.snap.last : env.snap.ask ?? env.snap.last;
  const fill = roundToTick(pos.side === 'long' ? raw * (1 - env.slippage) : raw * (1 + env.slippage), env.spec.tickSize);
  return applyClose(account, pos, fill, reason, env.snap.now, logs, audit, env.takerFee ?? TAKER_FEE, raw);
}

export function flattenAll(account: PaperAccount, priceOf: (symbol: string, side: Side) => number, now: number, slippage: number, reason: string, takerFee = TAKER_FEE): PaperEffect {
  let next = account;
  const logs: LogLine[] = [];
  const audit: AuditRow[] = [];
  for (const pos of account.positions) {
    const raw = priceOf(pos.symbol, pos.side);
    const fill = pos.side === 'long' ? raw * (1 - slippage) : raw * (1 + slippage);
    const effect = applyClose(next, pos, fill, reason, now, [], [], takerFee, raw);
    next = effect.account;
    logs.push(...effect.logs);
    audit.push(...effect.audit);
  }
  if (!account.positions.length) pushLog(logs, 'ORDER', '没有需要平掉的模拟仓', now);
  return { account: next, logs, audit, ok: true, message: '已平掉模拟仓' };
}

function applyClose(
  account: PaperAccount,
  pos: Position,
  fill: number,
  reason: string,
  now: number,
  logs: LogLine[],
  audit: AuditRow[],
  takerFee = TAKER_FEE,
  exitReference = fill,
): PaperEffect {
  const exitFee = Math.abs(fill * pos.qty) * takerFee;
  const gross = (pos.side === 'long' ? fill - pos.entry : pos.entry - fill) * pos.qty;
  const pnl = gross - pos.entryFee - exitFee + pos.funding;
  const trade: ClosedTrade = {
    id: uid('trd'),
    source: 'paper',
    strategyId: pos.strategyId || 'manual',
    symbol: pos.symbol,
    side: pos.side,
    qty: pos.qty,
    entry: pos.entry,
    exit: fill,
    stop: pos.stop,
    target: pos.target,
    signalAt: pos.signalAt,
    openedAt: pos.openedAt,
    settlement: share(pos),
    closedAt: now,
    fee: pos.entryFee + exitFee,
    funding: pos.funding,
    slippage: pos.slippage + Math.abs(fill - exitReference) * pos.qty,
    pnl,
    plannedLoss: pos.plannedLoss,
    exitReason: reason,
    reasons: pos.reasons,
    example: pos.example,
  };
  const order: PaperOrder = {
    id: uid('ord'),
    clientId: uid('cid'),
    symbol: pos.symbol,
    side: pos.side === 'long' ? 'short' : 'long',
    action: 'close',
    type: 'market',
    qty: pos.qty,
    price: null,
    stop: pos.stop,
    target: pos.target,
    status: 'filled',
    createdAt: now,
    updatedAt: now,
    filledQty: pos.qty,
    fillPrice: fill,
    reason,
    strategyId: pos.strategyId,
    fok: false,
  };
  pushLog(logs, 'ORDER', `${pos.symbol} 平仓 已成交 ${fmtPx(fill)}，${reason}`, now);
  pushAudit(audit, { t: now, symbol: pos.symbol, event: '订单回报', result: '已成交', reason, ms: 1 });
  const next: PaperAccount = {
    ...account,
    wallet: account.wallet + pos.margin + gross - exitFee,
    positions: account.positions.filter((p) => p.id !== pos.id),
    orders: [order, ...account.orders].slice(0, 200),
    trades: [trade, ...account.trades].slice(0, 400),
  };
  return { account: markEquity(next, now), logs, audit, ok: true, message: '已平仓' };
}

/**
 * 浮盈达到开仓止损距离的一半加仓一次，达到一倍则减仓一半。
 * 阈值是程序写的，不是老恶魔样本里的固定数字。浮亏不加仓。
 */
export function liveScaleAction(pos: Position, price: number): 'add' | 'reduce' | null {
  const dist = pos.riskDistance ?? Math.abs(pos.entry - pos.stop);
  if (!(dist > 0) || !(price > 0)) return null;
  const move = pos.side === 'long' ? price - pos.entry : pos.entry - price;
  if (move <= 0) return null;
  if (!pos.reduced && move >= dist) return 'reduce';
  if (!pos.added && move >= dist * 0.5) return 'add';
  return null;
}

export function reducePosition(account: PaperAccount, symbol: string, env: PaperEnv): PaperEffect {
  const logs: LogLine[] = [];
  const audit: AuditRow[] = [];
  const pos = selectPosition(account, symbol, env.positionId);
  if (!pos) return { account, logs, audit, ok: false, message: '没有这个持仓' };
  const raw = pos.side === 'long' ? env.snap.bid ?? env.snap.last : env.snap.ask ?? env.snap.last;
  const fill = roundToTick(pos.side === 'long' ? raw * (1 - env.slippage) : raw * (1 + env.slippage), env.spec.tickSize);
  const half = floorToStep(pos.qty / 2, env.spec.stepSize);
  if (!(half >= env.spec.minQty) || pos.qty - half < env.spec.minQty) {
    return applyClose(account, pos, fill, '减仓', env.snap.now, logs, audit, env.takerFee ?? TAKER_FEE, raw);
  }
  const portion = half / pos.qty;
  // 入场费与资金现金流已记入钱包，减仓仅在成交记录和剩余仓位间分摊。
  const allocatedFee = pos.entryFee * portion;
  const allocatedFunding = pos.funding * portion;
  const allocatedSlip = pos.slippage * portion;
  const exitFee = Math.abs(fill * half) * (env.takerFee ?? TAKER_FEE);
  const gross = (pos.side === 'long' ? fill - pos.entry : pos.entry - fill) * half;
  const released = pos.margin * portion;
  const trade: ClosedTrade = {
    id: uid('trd'),
    source: 'paper',
    strategyId: pos.strategyId || 'manual',
    symbol: pos.symbol,
    side: pos.side,
    qty: half,
    entry: pos.entry,
    exit: fill,
    stop: pos.stop,
    target: pos.target,
    signalAt: pos.signalAt,
    openedAt: pos.openedAt,
    settlement: share(pos, portion),
    closedAt: env.snap.now,
    fee: allocatedFee + exitFee,
    funding: allocatedFunding,
    slippage: allocatedSlip + Math.abs(fill - raw) * half,
    pnl: gross - exitFee - allocatedFee + allocatedFunding,
    plannedLoss: pos.plannedLoss * portion,
    exitReason: '减仓',
    reasons: pos.reasons,
    example: pos.example,
  };
  pushLog(logs, 'ORDER', `${pos.symbol} 减仓 已成交 ${fmtPx(fill)}，留下 ${pos.qty - half}`, env.snap.now);
  pushAudit(audit, { t: env.snap.now, symbol, event: '订单回报', result: '已成交', reason: '减仓', ms: 1 });
  const next: PaperAccount = {
    ...account,
    wallet: account.wallet + released + gross - exitFee,
    positions: account.positions.map((p) =>
      p.id === pos.id
        ? {
            ...p,
            qty: p.qty - half,
            settlement: share(p, 1 - portion),
            margin: p.margin - released,
            entryFee: p.entryFee - allocatedFee,
            funding: p.funding - allocatedFunding,
            slippage: p.slippage - allocatedSlip,
            plannedLoss: p.plannedLoss * (1 - portion),
            reduced: true,
          }
        : p,
    ),
    orders: [
      {
        id: uid('ord'),
        clientId: uid('cid'),
        symbol,
        side: pos.side === 'long' ? 'short' : 'long',
        action: 'close',
        type: 'market',
        qty: half,
        price: null,
        stop: pos.stop,
        target: pos.target,
        status: 'filled',
        createdAt: env.snap.now,
        updatedAt: env.snap.now,
        filledQty: half,
        fillPrice: fill,
        reason: '减仓',
        strategyId: pos.strategyId,
        fok: false,
      } satisfies PaperOrder,
      ...account.orders,
    ].slice(0, 200),
    trades: [trade, ...account.trades].slice(0, 400),
  };
  return { account: markEquity(next, env.snap.now), logs, audit, ok: true, message: '已减仓' };
}

export function addToPosition(account: PaperAccount, symbol: string, env: PaperEnv): PaperEffect {
  const pos = selectPosition(account, symbol, env.positionId);
  if (!pos) return { account, logs: [], audit: [], ok: false, message: '没有这个持仓' };
  const qty = floorToStep((pos.baseQty ?? pos.qty) / 2, env.spec.stepSize);
  if (!(qty >= env.spec.minQty)) return { account, logs: [], audit: [], ok: false, message: '加仓数量低于最小步长' };
  return submitPaper(
    account,
    {
      symbol,
      side: pos.side,
      type: 'market',
      price: null,
      trigger: null,
      qty,
      stop: pos.stop,
      target: pos.target,
      fok: false,
      strategyId: pos.strategyId,
      autoQty: false,
      scale: 'add',
    },
    env,
  );
}

/** 用最新价检查止损、止盈和未成交委托。同一时刻止损优先于止盈。 */
export function onQuotes(
  account: PaperAccount,
  quotes: Record<string, MarketSnap>,
  specs: Record<string, SymbolSpec>,
  slippage = DEFAULT_SLIPPAGE,
  pauseNew = false,
  corr: (a: string, b: string) => number | null = () => null,
  limits: Pick<PaperEnv, 'leverageMin' | 'leverageMax' | 'maxMargin' | 'takerFee' | 'hedgeMode' | 'equity'> = {},
  entryReady: (symbol:string)=>boolean = ()=>true,
): PaperEffect {
  let next = account;
  const logs: LogLine[] = [];
  const audit: AuditRow[] = [];
  for (const order of account.orders.filter((o) => o.status === 'open')) {
    if(!pauseNew && !entryReady(order.symbol))continue;
    const snap = quotes[order.symbol];
    const spec = specs[order.symbol];
    if (!snap || !spec) continue;
    const trigger = order.price ?? snap.last;
    const hit =
      order.type === 'limit'
        ? order.side === 'long'
          ? (snap.ask ?? snap.last) <= trigger
          : (snap.bid ?? snap.last) >= trigger
        : order.type === 'stop'
          ? order.side === 'long'
            ? snap.last >= trigger
            : snap.last <= trigger
          : false;
    if (!hit) continue;
    if (pauseNew) {
      pushLog(logs, 'RISK', `${order.symbol} 已暂停开新仓，挂单取消`, snap.now);
      next = {
        ...next,
        orders: next.orders.map((o) => (o.id === order.id ? { ...o, status: 'canceled', reason: '已暂停开新仓', updatedAt: snap.now } : o)),
      };
      continue;
    }
    const draft: DraftOrder = {
      symbol: order.symbol,
      side: order.side,
      type: order.type === 'limit' ? 'limit' : 'market',
      price: order.type === 'limit' ? trigger : null,
      trigger: null,
      qty: order.qty,
      stop: order.stop,
      target: order.target,
      fok: false,
      strategyId: order.strategyId,
      autoQty: false,
    };
    const env: PaperEnv = { spec, snap, pauseNew, corr, slippage, ...limits,
      equity: limits.equity == null ? undefined : limits.equity + next.wallet - account.wallet };
    const q = quoteOrder(
      { ...next, orders: next.orders.filter((o) => o.id !== order.id) },
      draft,
      env,
    );
    if (order.type === 'limit' && q.fill > 0) {
      q.maker = true;
      q.fee = q.notional * MAKER_FEE;
    }
    if (!q.decision.ok) {
      pushLog(logs, 'RISK', `${order.symbol} 挂单触发后被风控拦住：${q.decision.reasons[0]}`, snap.now);
      next = {
        ...next,
        orders: next.orders.map((o) => (o.id === order.id ? { ...o, status: 'canceled', reason: q.decision.reasons[0], updatedAt: snap.now } : o)),
      };
      continue;
    }
    const stripped = { ...next, orders: next.orders.filter((o) => o.id !== order.id) };
    const opened = fillOpen(stripped, draft, env, q, uid('cid'), logs, audit);
    next = opened.account;
  }
  for (const pos of [...next.positions]) {
    const snap = quotes[pos.symbol];
    const spec = specs[pos.symbol];
    if (!snap || !spec) continue;
    const px = pos.side === 'long' ? snap.bid ?? snap.last : snap.ask ?? snap.last;
    const hitStop = pos.side === 'long' ? px <= pos.stop : px >= pos.stop;
    const hitTarget = pos.side === 'long' ? px >= pos.target : px <= pos.target;
    const expired = pos.strategyId === PULSE && snap.now - pos.openedAt >= HOLD_MS;
    if (!hitStop && !hitTarget && !expired) continue;
    const reason = hitStop ? '止损' : hitTarget ? '止盈' : '盘口策略超时';
    const raw = hitTarget && !hitStop ? pos.target : px;
    const fill = pos.side === 'long' ? raw * (1 - slippage) : raw * (1 + slippage);
    const effect = applyClose(next, pos, roundToTick(fill, spec.tickSize), reason, snap.now, logs, audit, limits.takerFee ?? TAKER_FEE, raw);
    next = effect.account;
  }
  return { account: next, logs, audit, ok: true, message: '' };
}

export function accrueFunding(account: PaperAccount, events: { symbol: string; t: number; rate: number; markPrice?: number }[], markOf: (symbol: string) => number): PaperAccount {
  let wallet = account.wallet;
  const grouped = new Map<string, typeof events>();
  for (const e of events) {
    const list = grouped.get(e.symbol) ?? [];
    list.push(e);
    grouped.set(e.symbol, list);
  }
  function settle<T extends Position | ClosedTrade>(row: T): T {
    // 旧成交没有分批记录，保持原账。旧持仓从最后结算点继续。
    if (row.example || ('closedAt' in row && (!row.settlement || row.source !== 'paper'))) return row;
    const history = row.settlement ?? share(row as Position);
    const paid = new Set(history.paid);
    let delta = 0;
    for (const ev of grouped.get(row.symbol) ?? []) {
      if (ev.t <= (history.legacyUntil ?? row.openedAt) || paid.has(ev.t) ||
          ('closedAt' in row && ev.t > row.closedAt)) continue;
      const qty = history.lots.reduce((v, l) => v + (l.from < ev.t ? l.qty : 0), 0);
      const price = ev.markPrice ?? markOf(row.symbol);
      if (!(qty > 0 && price > 0 && Number.isFinite(price) && Number.isFinite(ev.rate))) continue;
      delta += (row.side === 'long' ? -1 : 1) * qty * price * ev.rate;
      paid.add(ev.t);
    }
    if (paid.size === history.paid.length) return row;
    wallet += delta;
    return { ...row, settlement: { ...history, paid: [...paid] }, funding: row.funding + delta,
      ...('closedAt' in row ? { pnl: row.pnl + delta } : {}) };
  }
  const positions = account.positions.map(settle);
  const trades = account.trades.map(settle);
  return { ...account, wallet, positions, trades };
}

export function markToMarket(account: PaperAccount, markOf: (pos: Position) => number): number {
  let v = account.wallet;
  for (const p of account.positions) {
    const mark = markOf(p);
    const gross = (p.side === 'long' ? mark - p.entry : p.entry - mark) * p.qty;
    v += p.margin + gross;
  }
  return v;
}

export function markEquity(account: PaperAccount, t: number, equity?: number): PaperAccount {
  const v = equity ?? account.wallet + account.positions.reduce((s, p) => s + p.margin, 0);
  const prev = account.equity[account.equity.length - 1];
  if (prev && t - prev.t < 30_000 && Math.abs(prev.v - v) < 0.01) return account;
  return { ...account, equity: [...account.equity, { t, v }].slice(-800) };
}

export function unrealized(pos: Position, mark: number): number {
  return (pos.side === 'long' ? mark - pos.entry : pos.entry - mark) * pos.qty;
}

/** 预览稿里的三笔持仓，只供界面对照。开仓价是示例，不是本机成交。 */
export function exampleAccount(now = Date.now()): PaperAccount {
  const mk = (
    symbol: string,
    side: Side,
    qty: number,
    entry: number,
    stop: number,
    target: number,
    leverage: number,
    strategyId: string,
    reasons: string[],
  ): Position => {
    const notional = qty * entry;
    const margin = notional / leverage;
    return {
      id: uid('ex'),
      symbol,
      side,
      qty,
      entry,
      stop,
      target,
      leverage,
      margin,
      plannedLoss: qty * Math.abs(entry - stop),
      strategyId,
      openedAt: now - 26 * 3600_000,
      signalAt: now - 30 * 3600_000,
      entryFee: notional * TAKER_FEE,
      funding: 0,
      slippage: 0,
      reasons,
      example: true,
    };
  };
  const positions = [
    mk('BTCUSDT', 'long', 0.012, 47612.4, 47180, 48690, 7, 'laoemo_trend', ['示例持仓，不是策略成交']),
    mk('NVDAUSDT', 'long', 4.2, 127.86, 126.92, 130.1, 10, 'range_va', ['示例持仓，不是策略成交']),
    mk('SAMSUNGUSDT', 'short', 2.28, 137.21, 139.4, 134.2, 5, 'two_b', ['示例持仓，不是策略成交']),
  ];
  const locked = positions.reduce((s, p) => s + p.margin + p.entryFee, 0);
  return {
    wallet: STARTING_WALLET - locked,
    positions,
    orders: [],
    trades: [],
    equity: [{ t: now - 6 * 3600_000, v: STARTING_WALLET }, { t: now, v: STARTING_WALLET - locked }],
    createdAt: now - 7 * 24 * 3600_000,
    example: true,
  };
}


export function ledgerStats(trades: ClosedTrade[]) {
  const groups = new Map<string, { count: number; net: number; fees: number; funding: number; peak: number; drawdown: number }>();
  for (const trade of trades.slice().reverse()) {
    if (trade.example || trade.source !== 'paper') continue;
    const stat = groups.get(trade.strategyId) ?? { count: 0, net: 0, fees: 0, funding: 0, peak: 0, drawdown: 0 };
    stat.count++;
    stat.net += trade.pnl;
    stat.fees += trade.fee;
    stat.funding += trade.funding;
    stat.peak = Math.max(stat.peak, stat.net);
    stat.drawdown = Math.max(stat.drawdown, stat.peak - stat.net);
    groups.set(trade.strategyId, stat);
  }
  return groups;
}
