import { ExchangeClock, timeSample } from '../engine/feedHealth';
import { PULSE, PULSE_SYMBOLS, topUs, Pulse, manualRun, validBook, executablePulse } from '../engine/pulse';
import { assessStrategy, type BacktestResult, type CheckItem } from '../engine/backtest';
import { logReturns, correlationLookup } from '../engine/correlation';
import { DEFAULT_WATCH, STARTING_WALLET, TF_MS, fallbackSpec } from '../engine/format';
import {
  aggregate,
  desktop,
  fetchFunding,
  fetchKlines,
  marketGet,
  parseDepth,
  parseExchangeInfo,
  parseTickers,
} from '../engine/market';
import {
  accrueFunding,
  addToPosition,
  closePosition,
  exampleAccount,
  flattenAll,
  freshAccount,
  markEquity,
  markToMarket,
  liveScaleAction,
  onQuotes,
  reducePosition,
  snapFrom,
  submitPaper,
  unrealized,
  withPaperCapital,
} from '../engine/paper';
import {
  reviewStrategy,
  sanitizeOverrides,
  sanitizeReview,
  skipUiBacktest,
  WEEK_MS,
  type ReviewDecision,
  type StoredReview,
} from '../engine/review';
import { sanitizePositionColumns, type PositionColumnId } from '../engine/columns';
import { compileStrategy, importStrategyText, readImportList, sanitizeDeletedIds, type StrategySpec } from '../engine/declarative';
import { M1_SYMBOLS, STRATEGIES, everyStrategy, replaceImported, strategyById, withParams, type Strategy } from '../engine/strategies';
import { startPublicStream, type PublicStream } from '../engine/stream';
import type { MarketSnap } from '../engine/paper';
import type {
  AuditRow,
  Candle,
  ClosedTrade,
  DataSource,
  DepthBook,
  DraftOrder,
  FundingPoint,
  LogLine,
  PaperAccount,
  StrategyMode,
  SymbolSpec,
  Ticker,
  Timeframe,
  ViewId,
} from '../engine/types';

export interface Settings {
  theme: 'dark' | 'light' | 'system';
  upColor: 'red' | 'green';
  density: 'compact' | 'standard' | 'loose';
  proxy: string;
  pauseNew: boolean;
  slippageBps: number;
  notify: boolean;
  overviewRange: '24h' | '7d' | '30d' | 'all';
  desk: 'paper' | 'live';
  paperCapital: number;
  maxMargin: number;
  leverageMin: number;
  leverageMax: number;
  takerFeeBps: number;
  positionColumns: PositionColumnId[];
}

export interface LabPack {
  result: BacktestResult;
  doubled: BacktestResult;
  checks: CheckItem[];
}

export interface Note {
  text: string;
  tags: string[];
}

export interface AppState {
  ready: boolean;
  view: ViewId;
  settings: Settings;
  catalog: SymbolSpec[];
  tickers: Record<string, Ticker>;
  depth: DepthBook | null;
  source: DataSource;
  feed: 'off' | 'push' | 'down';
  latencyMs: number | null;
  snapshotAsOf: number | null;
  watch: string[];
  chartSymbol: string;
  account: PaperAccount;
  logs: LogLine[];
  audit: AuditRow[];
  modes: Record<string, StrategyMode>;
  paramOverrides: Record<string, Record<string, number>>;
  review: StoredReview;
  lab: Record<string, LabPack>;
  labId: string;
  reviewKey: string | null;
  notes: Record<string, Note>;
  toast: string | null;
  clock: number;
  manualObserve: string[];
  marketEpoch: number;
  settingsSection: string;
}

const candleBook = new Map<string, Candle[]>();
const fundingBook = new Map<string, FundingPoint[]>();
const scanned = new Map<string, number>();
const observeEntries = new Map<string, number[]>();
const lastTakeProfit = new Map<string, { side: 'long' | 'short'; t: number }>();

const listeners = new Set<() => void>();
let saveTimer = 0;

const clock = new ExchangeClock();
const exchangeNow = () => clock.now();
let route = '检查线路';
let routeReady = false;
let syncing = false;
let freshBookAt = 0;
let latestEvent = 0;
let reconnects = 0;
let streamNote = '等待推送';
let networkId = 0;

function invalidateBooks() {
  waiting.clear();
  lastReceived.clear();
  recentBook.clear();
  pendingBooks.clear();
  pendingKlines.clear();
  pulses.clear();
  freshBookAt = latestEvent = 0;
}

async function syncTime(count = 1) {
  if (syncing || !routeReady) return;
  syncing = true;
  const id = networkId;
  try {
    for (let i = 0; i < count; i++) {
      const start = Date.now();
      const { data } = await marketGet('/fapi/v1/time');
      if (id !== networkId) return;
      const sample = timeSample(start, Date.now(), Number((data as {serverTime?: number}).serverTime));
      if (!sample) continue;
      const old = clock.sample?.offset ?? 0;
      clock.record(sample);
      if (Math.abs((clock.sample?.offset ?? 0) - old) > 500) {
        invalidateBooks();
        bootAt = exchangeNow();
      }
      if (sample.rtt <= 150) break;
    }
  } catch(e) {
    if(id===networkId && /HTTP (403|451)/.test(String(e))){clock.sample=undefined;waiting.clear();}
  }
  finally { syncing = false; }
}

export function networkInfo() {
  const now = exchangeNow();
  const timing = clock.sample;
  const age = latestEvent ? Math.round(now - latestEvent) : null;
  const ok = age != null && age >= 0 && age < 3000 && freshBookAt > 0 && performance.now() - freshBookAt < 3000;
  const message = ok ? '盘口正常' : freshBookAt ? '等待新报价' : streamNote;
  const calibration = timing ? '校时 ' + (timing.offset > 0 ? '+' : '') + timing.offset + ' ms · 往返 ' + timing.rtt + ' ms' : '未校时 · 本机时间';
  return { ok, age, message, summary: route + ' · ' + calibration + ' · ' + message + ' · 重连 ' + reconnects + ' 次' };
}

export async function applyProxy(value: string) {
  const proxy = value.trim();
  const bridge = desktop();
  if (!bridge?.setProxy && proxy) return '浏览器预览使用系统网络';
  const id = ++networkId;
  const result = await bridge?.setProxy?.(proxy);
  if (id !== networkId) return '线路已更新';
  if (result && !result.ok) {
    if (!routeReady) route = '代理设置失败，请检查地址';
    return result.error || '代理设置失败';
  }
  route = result?.route ?? '浏览器网络';
  routeReady = true;
  marketStream?.stop();
  marketStream = null;
  invalidateBooks();
  clock.sample = undefined;
  if(catalogAt){catalogAt=0;void refreshCatalog().catch(()=>{});}
  streamNote = '正在连接';
  patch({ feed: 'off', settings: { ...state.settings, proxy } }, proxy !== state.settings.proxy);
  void syncTime(3);
  ensureMarketStream();
  return route + ' · 已重新连接行情通道';
}

const defaultModes = Object.fromEntries(STRATEGIES.map((s) => [s.id, s.defaultMode])) as Record<string, StrategyMode>;
let deletedIds: string[] = [];
let importedSpecs: StrategySpec[] = [];

function activeStrategies(): Strategy[] {
  return everyStrategy().filter((s) => !deletedIds.includes(s.id));
}

function builtinPool(): Strategy[] {
  return STRATEGIES.filter((s) => !deletedIds.includes(s.id));
}

function importedModeMap(): Record<string, StrategyMode> {
  const modes: Record<string, StrategyMode> = {};
  for (const spec of importedSpecs) modes[spec.id] = state.modes[spec.id] === 'running' ? 'running' : 'observe';
  return modes;
}

function modesFromReview(review: StoredReview, base: Record<string, StrategyMode> = defaultModes): Record<string, StrategyMode> {
  const modes = { ...base };
  for (const item of review.items) {
    const strat = strategyById(item.strategyId);
    if (!strat || strat.role === 'filter') continue;
    if (strat.defaultMode !== 'running') {
      modes[strat.id] = strat.defaultMode;
      continue;
    }
    if (item.action === 'pause') modes[strat.id] = 'observe';
    else if (item.action === 'keep' || item.action === 'change') modes[strat.id] = 'running';
  }
  return modes;
}

function liveStrategy(strat: Strategy): Strategy {
  const patch = state.paramOverrides[strat.id];
  return patch ? withParams(strat, patch) : strat;
}

function defaultSettings(): Settings {
  return {
    theme: 'dark',
    upColor: 'green',
    density: 'standard',
    proxy: '',
    pauseNew: false,
    slippageBps: 2,
    notify: false,
    overviewRange: '7d',
    desk: 'paper',
    paperCapital: 10_000,
    maxMargin: 10_000,
    leverageMin: 1,
    leverageMax: 150,
    takerFeeBps: 5,
    positionColumns: sanitizePositionColumns(undefined),
  };
}

let state: AppState = {
  ready: false,
  view: readHash(),
  settings: defaultSettings(),
  catalog: [],
  tickers: {},
  depth: null,
  source: 'loading',
  feed: 'off',
  latencyMs: null,
  snapshotAsOf: null,
  watch: [...DEFAULT_WATCH],
  chartSymbol: 'NVDAUSDT',
  account: freshAccount(),
  logs: [],
  audit: [],
  modes: defaultModes,
  paramOverrides: {},
  review: { at: null, nextAt: null, items: [] },
  lab: {},
  labId: 'range_va',
  reviewKey: null,
  notes: {},
  toast: null,
  clock: Date.now(),
  manualObserve: [],
  marketEpoch: 0,
  settingsSection: '外观与显示',
};

function readHash(): ViewId {
  const id = (location.hash || '').replace('#/', '') as ViewId;
  const ok: ViewId[] = ['suite','research', 'overview', 'chart', 'lab', 'review', 'trade', 'risk', 'settings'];
  return ok.includes(id) ? id : 'overview';
}

export function getState(): AppState {
  return state;
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let lastLimits = '';
function publishLimits(){
  const {pauseNew,takerFeeBps,slippageBps,maxMargin,leverageMin,leverageMax}=state.settings;
  const limits={pauseNew,takerFeeBps,slippageBps,maxMargin,leverageMin,leverageMax};
  const id=JSON.stringify(limits);
  if(id!==lastLimits){lastLimits=id;desktop()?.labSettings?.(limits);}
}
function emit(persist = false) {
  if(persist || !lastLimits)publishLimits();
  listeners.forEach((fn) => fn());
  if (persist) scheduleSave();
}

function patch(partial: Partial<AppState>, persist = false) {
  state = { ...state, ...partial };
  emit(persist);
}

function scheduleSave() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveNow, 400);
}

function saveNow() {
  const blob = JSON.stringify({
    v: 1,
    settings: state.settings,
    watch: state.watch,
    chartSymbol: state.chartSymbol,
    account: state.account,
    logs: state.logs.slice(0, 300),
    audit: state.audit.slice(0, 400),
    modes: state.modes,
    manualObserve: state.manualObserve,
    paramOverrides: state.paramOverrides,
    review: state.review,
    notes: state.notes,
    labId: state.labId,
    deletedIds,
    imports: importedSpecs,
  });
  try {
    localStorage.setItem('qw.v1', blob);
  } catch {
    /* 配额满了就放弃这次本地缓存 */
  }
  desktop()?.saveState?.(blob);
}

function hydrate(raw: string | null) {
  if (!raw) return;
  try {
    const data = JSON.parse(raw) as Partial<AppState> & { v?: number; settings?: Settings };
    if (!data || data.v !== 1) return;
    const review = sanitizeReview(data.review);
    // 旧账本没有保存手动标志，保守地保留已有的观察选择。
    const manualObserve = STRATEGIES.filter((s) => s.defaultMode === 'running' &&
      (Array.isArray(data.manualObserve) ? data.manualObserve.includes(s.id) : data.modes?.[s.id] === 'observe')
    ).map((s) => s.id);
    const paramOverrides = sanitizeOverrides(data.paramOverrides);
    const saved = data as { deletedIds?: unknown; imports?: unknown; modes?: Record<string, StrategyMode> };
    deletedIds = sanitizeDeletedIds(saved.deletedIds);
    importedSpecs = readImportList(saved.imports);
    replaceImported(importedSpecs.map(compileStrategy));
    const modes = modesFromReview(review);
    for (const s of STRATEGIES) if (manualRun(s.id) && !deletedIds.includes(s.id) && saved.modes?.[s.id] === 'running') modes[s.id] = 'running';
    for (const id of manualObserve) modes[id] = 'observe';
    for (const spec of importedSpecs) modes[spec.id] = saved.modes?.[spec.id] === 'running' ? 'running' : 'observe';
    const known = everyStrategy().some((s) => s.id === data.labId && !deletedIds.includes(s.id));
    state = {
      ...state,
      settings: {
        ...defaultSettings(),
        ...(data.settings || {}),
        positionColumns: sanitizePositionColumns(data.settings?.positionColumns),
      },
      watch: data.watch?.length ? data.watch : state.watch,
      chartSymbol: data.chartSymbol || state.chartSymbol,
      account: data.account || state.account,
      logs: data.logs || [],
      audit: data.audit || [],
      manualObserve,
      modes,
      paramOverrides,
      review,
      notes: data.notes || {},
      labId: known && data.labId ? data.labId : activeStrategies()[0]?.id || STRATEGIES[0].id,
    };
  } catch {
    /* 坏掉的本地状态直接忽略 */
  }
}

export function candlesOf(symbol: string, tf: Timeframe): Candle[] {
  if (tf === '1d' && !candleBook.get(`${symbol}|1d`)?.length) return aggregate(candleBook.get(`${symbol}|4h`) || candleBook.get(`${symbol}|1h`) || [], TF_MS['1d']);
  return candleBook.get(`${symbol}|${tf}`) || [];
}

export function specOf(symbol: string): SymbolSpec {
  return state.catalog.find((s) => s.symbol === symbol) || fallbackSpec(symbol);
}

export function lastPrice(symbol: string): number {
  const t = state.tickers[symbol];
  if (t && t.last > 0) return t.last;
  const c4 = candleBook.get(`${symbol}|4h`);
  const c1 = candleBook.get(`${symbol}|1h`);
  return c4?.[c4.length - 1]?.c || c1?.[c1.length - 1]?.c || 0;
}

export function changePct(symbol: string): number {
  const t = state.tickers[symbol];
  if (t && Number.isFinite(t.changePct)) return t.changePct;
  const cs = candleBook.get(`${symbol}|1h`) || [];
  if (cs.length < 25) return 0;
  const a = cs[cs.length - 25].c;
  const b = cs[cs.length - 1].c;
  return a > 0 ? (b / a - 1) * 100 : 0;
}

export function corrOf(a: string, b: string): number | null {
  return buildCorr()(a, b);
}

function buildCorr() {
  const rets: Record<string, number[]> = {};
  const symbols = new Set<string>([...state.watch, ...DEFAULT_WATCH]);
  for (const s of symbols) {
    const cs = candleBook.get(`${s}|1h`);
    if (cs?.length) rets[s] = logReturns(cs.map((c) => c.c));
  }
  return correlationLookup(rets);
}

function slippage() {
  return Math.max(0, state.settings.slippageBps) / 10_000;
}

function paperLimits() {
  const settings = state.settings;
  const leverageMin = Math.max(1, Math.floor(settings.leverageMin || 1));
  const leverageMax = Math.max(leverageMin, Math.floor(settings.leverageMax || leverageMin));
  return {
    hedgeMode: true,
    leverageMin,
    leverageMax,
    maxMargin: Math.max(0, settings.maxMargin),
    takerFee: Math.max(0, settings.takerFeeBps) / 10_000,
  };
}

function pushEffects(logs: LogLine[], audit: AuditRow[], account: PaperAccount, toast?: string) {
  state = {
    ...state,
    account,
    logs: [...logs, ...state.logs].slice(0, 300),
    audit: [...audit, ...state.audit].slice(0, 400),
    toast: toast ?? state.toast,
  };
  emit(true);
  noteTakeProfit(account);
  if (toast) {
    const msg = toast;
    window.setTimeout(() => {
      if (state.toast === msg) {
        state = { ...state, toast: null };
        emit(false);
      }
    }, 2600);
  }
}

export function setView(view: ViewId) {
  location.hash = `/${view}`;
  patch({ view });
}

export function setChartSymbol(chartSymbol: string) {
  patch({ chartSymbol, depth: null, view: 'chart' }, true);
  location.hash = '/chart';
  void refreshDepth(chartSymbol);
  void ensureKlines(chartSymbol, '4h');
  ensureMarketStream();
}

export function toggleWatch(symbol: string) {
  const watch = state.watch.includes(symbol) ? state.watch.filter((s) => s !== symbol) : [...state.watch, symbol];
  patch({ watch }, true);
  ensureMarketStream();
}

export function updateSettings(partial: Partial<Settings>) {
  if (partial.pauseNew) waiting.clear();
  const settings = { ...state.settings, ...partial };
  const changed = settings.takerFeeBps !== state.settings.takerFeeBps ||
    settings.slippageBps !== state.settings.slippageBps;
  patch({ settings, ...(changed ? { lab: {} } : {}) }, true);
}

export function setSettingsSection(settingsSection: string) {
  patch({ settingsSection });
}

export function setLab(labId: string) {
  if (!activeStrategies().some((s) => s.id === labId)) return;
  patch({ labId }, true);
}

export function deleteStrategy(id: string) {
  for (const [k, v] of waiting) if (v.draft.strategyId === id) waiting.delete(k);
  const strat = strategyById(id);
  if (!strat || deletedIds.includes(id)) return;
  deletedIds = [...deletedIds, id];
  const open = state.account.positions.filter((p) => p.strategyId === id).length;
  const visible = activeStrategies();
  const labId = visible.some((s) => s.id === state.labId) ? state.labId : visible[0]?.id || state.labId;
  const modes = { ...state.modes, [id]: strat.role === 'filter' ? state.modes[id] || 'observe' : 'observe' };
  const toast = open
    ? `已移除「${strat.name}」。不再盯盘，也不再开新仓。已有 ${open} 笔模拟持仓保留，止损和止盈仍按价格执行。`
    : `已移除「${strat.name}」。不再盯盘，也不再开新仓。历史成交还在。`;
  patch({ modes, labId, toast }, true);
  ensureMarketStream();
  window.setTimeout(() => {
    if (state.toast === toast) patch({ toast: null });
  }, 4200);
}

export function restoreStrategy(id: string) {
  const strat = strategyById(id);
  if (!strat || !deletedIds.includes(id)) return;
  deletedIds = deletedIds.filter((item) => item !== id);
  const modes = { ...state.modes, [id]: strat.role === 'filter' ? state.modes[id] || 'observe' : 'observe' };
  const toast = `已放回「${strat.name}」。先保持观察，不会马上开新仓。`;
  const manualObserve = strat.role !== 'filter' && strat.defaultMode === 'running'
    ? [...new Set([...state.manualObserve, id])] : state.manualObserve;
  patch({ manualObserve, modes, labId: id, toast }, true);
  ensureMarketStream();
  window.setTimeout(() => {
    if (state.toast === toast) patch({ toast: null });
  }, 3200);
}

export function importStrategyFile(text: string) {
  const parsed = importStrategyText(text);
  if (!parsed.ok) {
    toast(parsed.error);
    return;
  }
  for (const [k, v] of waiting) if (v.draft.strategyId === parsed.spec.id) waiting.delete(k);
  const index = importedSpecs.findIndex((s) => s.id === parsed.spec.id);
  importedSpecs = index >= 0 ? importedSpecs.map((s, i) => (i === index ? parsed.spec : s)) : [...importedSpecs, parsed.spec];
  deletedIds = deletedIds.filter((id) => id !== parsed.spec.id);
  replaceImported(importedSpecs.map(compileStrategy));
  const modes = { ...state.modes };
  modes[parsed.spec.id] = 'observe';
  const message = `已${index >= 0 ? '更新' : '导入'}「${parsed.spec.name}」。默认只观察，不会开模拟仓。`;
  patch({ modes, labId: parsed.spec.id, view: 'lab', toast: message }, true);
  location.hash = '/lab';
  window.setTimeout(() => {
    if (state.toast === message) patch({ toast: null });
  }, 3200);
}

export function deletedStrategies(): Strategy[] {
  return everyStrategy().filter((s) => deletedIds.includes(s.id));
}

export function rerunLab() {
  const current = strategyById(state.labId);
  if (current && skipUiBacktest(current, barsOf(current))) {
    toast('这段样本不在界面里重跑，避免把窗口卡死。结论已经写在说明里。');
    return;
  }
  runOne(state.labId);
  emit(false);
  toast('回测已按收盘数据和当前费用设置重算');
}

export function setMode(id: string, mode: StrategyMode) {
  for (const [k, v] of waiting) if (v.draft.strategyId === id) waiting.delete(k);
  const strat = strategyById(id);
  if (!strat) return;
  if (deletedIds.includes(id)) return;
  if (strat.abandoned && mode === 'running') {
    patch({ toast: '这套回测后应放弃，不能在模拟盘开仓' });
    return;
  }
  if (strat?.defaultMode === 'research' && mode === 'running') {
    patch({ toast: '研究中的策略只能回测，不能在模拟盘开仓' });
    return;
  }
  const manualObserve = state.manualObserve.filter((key) => key !== id);
  if (mode === 'observe' && !strat.imported) manualObserve.push(id);
  patch({ manualObserve, modes: { ...state.modes, [id]: mode } }, true);
  toast(strat.name + (mode === 'running' ? state.settings.pauseNew ? ' 已启动，当前全局暂停开仓' : ' 已启动模拟，等待新信号' : ' 已切换为观察，停止新开仓'));
  ensureMarketStream();
}

export function openReview(key: string) {
  location.hash = '/review';
  patch({ reviewKey: key, view: 'review' });
}

export function saveNote(key: string, note: Note) {
  patch({ notes: { ...state.notes, [key]: note } }, true);
}

export function toast(message: string) {
  patch({ toast: message });
  window.setTimeout(() => {
    if (state.toast === message) patch({ toast: null });
  }, 3200);
}

function latestFunding(symbol: string): number | null {
  const rows = fundingBook.get(symbol);
  return rows?.length ? rows[rows.length - 1].rate : null;
}

// 自动信号只接受生成后到达的新盘口。过期、暂停、移除、全平后不重放。
const waiting = new Map<string, { draft: DraftOrder; after: number; until: number; reverse: boolean }>();
let rankedUs: string[] = [];
let rankedAt = 0;
let catalogAt = 0;
const lastReceived = new Map<string, number>();
export function pulseSymbols() {
  return [...PULSE_SYMBOLS, ...rankedUs];
}
function eligible(symbol: string) {
  return PULSE_SYMBOLS.includes(symbol) || (exchangeNow() - rankedAt < 120_000 && rankedUs.includes(symbol));
}
function updateRanking(next: string[]) {
  rankedAt = exchangeNow();
  const changed = next.join() !== rankedUs.join();
  for (const old of rankedUs) if (!next.includes(old)) {
    waiting.delete(PULSE + '|' + old);
    pulses.delete(old);
  }
  rankedUs = next;
  if (changed) ensureMarketStream();
}
const pulses = new Map<string, Pulse>();
const costBps = () => 2 * (state.settings.takerFeeBps + state.settings.slippageBps);
export function pulseStatus(symbol: string) {
  const p = pulses.get(symbol);
  const b = recentBook.get(symbol);
  const received = lastReceived.get(symbol);
  const age = received ? exchangeNow() - received : null;
  return { age, signals: p?.signals ?? 0, status: !eligible(symbol) ? '成交额排名过期' :
    age != null && (age >= 3000 || age < 0) ? '报价过期或时钟偏差' : !b ? '等待盘口' :
    !validBook(b, exchangeNow()) ? '盘口过期或无效' :
    state.account.positions.some(pos => pos.strategyId === PULSE && pos.symbol === symbol) ? '持仓中' :
    waiting.has(PULSE + '|' + symbol) ? '等待复核' : p?.status ?? '等待采样' };
}

function scanPulse(symbol: string, book: MarketSnap) {
  if (!eligible(symbol) || deletedIds.includes(PULSE)) return;
  const p = pulses.get(symbol) ?? new Pulse();
  pulses.set(symbol, p);
  const now = exchangeNow();
  const draft = p.sample(symbol, book, now, costBps());
  if (!draft) return;
  const archived = true;
  const blocked = archived || state.settings.pauseNew || state.modes[PULSE] !== 'running' ||
    state.account.positions.some(pos => pos.symbol === symbol && (pos.strategyId === PULSE || pos.side === draft.side));
  const text = '秒级盘口回归 · ' + symbol + (draft.side === 'long' ? ' 多 ' : ' 空 ') +
    (blocked ? '仅记录，未开仓' : '等待下一笔盘口') + ' · ' + draft.reasons?.[0];
  const log: LogLine = { id: PULSE + symbol + now, tag: 'SIGNAL', t: now, text };
  state = { ...state, logs: [log, ...state.logs].slice(0, 300) };
  if (!blocked) {
    const tp = lastTakeProfit.get(symbol);
    waiting.set(PULSE + '|' + symbol, { draft, after: now, until: now + 2000,
      reverse: Boolean(tp && tp.side !== draft.side && now - tp.t < 3000) });
  }
}

function matchSignals(symbol: string, book: MarketSnap) {
  for (const [key, pending] of waiting) {
    const { draft, after, until, reverse } = pending;
    const id = draft.strategyId!;
    if (exchangeNow() >= until || state.settings.pauseNew || deletedIds.includes(id) || state.modes[id] !== 'running') {
      waiting.delete(key);
      continue;
    }
    if (draft.symbol !== symbol || book.now <= after || exchangeNow() - book.now >= 3000 ||
        !(draft.side === 'long' ? book.askQty > 0 : book.bidQty > 0)) continue;
    waiting.delete(key);
    if (state.account.positions.some(p => p.symbol === symbol && (p.strategyId === id || p.side === draft.side))) continue;
    if (!(activeCatalog.length ? activeCatalog : state.catalog).some(s => s.symbol === symbol)) continue;
    if (id === PULSE && (!eligible(symbol) || !executablePulse(draft, book, costBps()))) continue;
    placeOrder(draft, reverse);
  }
}

function entryReady(symbol:string){
  const now=exchangeNow(),book=recentBook.get(symbol);
  return !!clock.sample && !!catalogAt && now>=catalogAt && now-catalogAt<30*60_000 &&
    activeCatalog.some(s=>s.symbol===symbol) && !!book && book.now<=now && now-book.now<3000;
}
export function placeOrder(draft: DraftOrder, reverse = false) {
 if(draft.strategyId)return;
  if(!entryReady(draft.symbol)){toast('暂停模拟新仓，等待币安校时、合约信息与有效盘口');return;}
  const book = draft.strategyId || !state.depth || state.chartSymbol !== draft.symbol ? recentBook.get(draft.symbol) : undefined;
  const snap = book && exchangeNow() - book.now < 3000
    ? { ...book, now: exchangeNow() }
    : snapFrom(lastPrice(draft.symbol), state.chartSymbol === draft.symbol ? state.depth : null, exchangeNow());
  const effect = submitPaper(state.account, draft, {
    spec: specOf(draft.symbol),
    snap,
    pauseNew: state.settings.pauseNew,
    corr: buildCorr(),
    slippage: slippage(),
    equity: accountEquity(),
    fundingRate: latestFunding(draft.symbol),
    immediateReverse: reverse,
    ...paperLimits(),
  });
  pushEffects(effect.logs, effect.audit, effect.account, effect.message);
  ensureMarketStream();
  if (!effect.ok && state.settings.notify && typeof Notification !== 'undefined') {
    if (Notification.permission === 'granted') new Notification('风控拦截', { body: effect.message });
    else if (Notification.permission === 'default') void Notification.requestPermission();
  }
}

export function closeSymbol(symbol: string, reason = '手动平仓', positionId?: string) {
  const effect = closePosition(
    state.account,
    symbol,
    {
      positionId,
      spec: specOf(symbol),
      snap: snapFrom(lastPrice(symbol), state.chartSymbol === symbol ? state.depth : null, exchangeNow()),
      pauseNew: state.settings.pauseNew,
      corr: buildCorr(),
      slippage: slippage(),
      equity: accountEquity(),
      ...paperLimits(),
    },
    reason,
  );
  pushEffects(effect.logs, effect.audit, effect.account, effect.message);
}

export function flatten(pause: boolean) {
  waiting.clear();
  const effect = flattenAll(
    state.account,
    (symbol, side) => markPrice(symbol, side),
    exchangeNow(),
    slippage(),
    pause ? '停止并平掉模拟仓' : '全部平仓',
    paperLimits().takerFee,
  );
  effect.account = { ...effect.account, orders: effect.account.orders.map(o => o.status === 'open'
    ? { ...o, status: 'canceled', updatedAt: exchangeNow(), reason: '全部平仓撤单' } : o) };
  if (pause) state = { ...state, settings: { ...state.settings, pauseNew: true } };
  pushEffects(effect.logs, effect.audit, effect.account, effect.message);
}

export function resetAccount() {
  waiting.clear();
  const account = freshAccount();
  state = { ...state, settings: { ...state.settings, paperCapital: 10_000 } };
  pushEffects(
    [{ id: `log-reset-${exchangeNow()}`, t: exchangeNow(), tag: 'ORDER', text: '模拟账本已清空，回到 10,000 USDT' }],
    [],
    account,
    '已恢复空白模拟账本',
  );
}

export function setPaperCapital(next: number) {
  if (!Number.isFinite(next) || next < 0 || next > 1_000_000_000) {
    toast('模拟资金要是 0 到 10 亿之间的数字');
    return;
  }
  const account = withPaperCapital(state.account, next);
  patch({ account, settings: { ...state.settings, paperCapital: next } }, true);
}

export function setDesk(desk: 'paper' | 'live') {
  patch({ settings: { ...state.settings, desk } }, true);
}

export function loadExample() {
  const account = exampleAccount();
  pushEffects(
    [{ id: `log-ex-${exchangeNow()}`, t: exchangeNow(), tag: 'ORDER', text: '已载入示例账本。这些持仓不是本机成交。' }],
    [],
    account,
    '示例账本只供界面对照',
  );
}

export function markPrice(symbol: string, side: 'long' | 'short'): number {
  const depth = state.chartSymbol === symbol ? state.depth : null;
  const last = lastPrice(symbol);
  if (side === 'long') return depth?.bids[0]?.price || last;
  return depth?.asks[0]?.price || last;
}

export function accountEquity(): number {
  return markToMarket(state.account, (pos) => markPrice(pos.symbol, pos.side));
}

export function positionUpnl(symbol: string, positionId: string): number {
  const pos = state.account.positions.find((p) => p.symbol === symbol && p.id === positionId);
  if (!pos) return 0;
  return unrealized(pos, markPrice(symbol, pos.side));
}

function putCandles(symbol: string, tf: Timeframe, rows: Candle[]) {
  if (rows.length) candleBook.set(`${symbol}|${tf}`, rows);
}

function mergeCandles(symbol: string, tf: Timeframe, rows: Candle[]) {
  if (!rows.length) return;
  const key = `${symbol}|${tf}`;
  const map = new Map((candleBook.get(key) || []).map((c) => [c.t, c]));
  for (const row of rows) map.set(row.t, row);
  let merged = [...map.values()].sort((a, b) => a.t - b.t);
  const cap = tf === '1m' ? 30_000 : 2_000;
  if (merged.length > cap) merged = merged.slice(merged.length - cap);
  candleBook.set(key, merged);
}

function seedPricesFromCandles() {
  const tickers = { ...state.tickers };
  for (const [key, rows] of candleBook) {
    if (!key.endsWith('|1h') && !key.endsWith('|4h')) continue;
    const symbol = key.split('|')[0];
    if (tickers[symbol]) continue;
    const last = rows[rows.length - 1];
    const prev = rows[Math.max(0, rows.length - 25)];
    tickers[symbol] = {
      symbol,
      last: last.c,
      changePct: prev.c > 0 ? (last.c / prev.c - 1) * 100 : 0,
      high: last.h,
      low: last.l,
      quoteVolume: 0,
    };
  }
  state = { ...state, tickers };
}

async function loadSnapshot() {
  const [catalogRes, k1, k4] = await Promise.all([
    fetch('./snapshot/catalog.json').then((r) => r.json()),
    fetch('./snapshot/klines-1h.json').then((r) => r.json()),
    fetch('./snapshot/klines-4h.json').then((r) => r.json()),
  ]);
  const symbols = (catalogRes.symbols || []) as SymbolSpec[];
  for (const [symbol, rows] of Object.entries(k1 as Record<string, Candle[]>)) putCandles(symbol, '1h', rows);
  for (const [symbol, rows] of Object.entries(k4 as Record<string, Candle[]>)) putCandles(symbol, '4h', rows);
  let extraSpecs: SymbolSpec[] = [];
  try {
    const specRes = await fetch('./snapshot/m1-specs.json');
    if (specRes.ok) extraSpecs = (await specRes.json()) as SymbolSpec[];
  } catch {
    /* 合约规格缺失时，1 分钟规则仍只观察 */
  }
  const have = new Set(symbols.map((s) => s.symbol));
  const catalog = [...symbols, ...extraSpecs.filter((s) => s?.symbol && !have.has(s.symbol))];
  const btc = (k1 as Record<string, Candle[]>).BTCUSDT;
  seedPricesFromCandles();
  state = {
    ...state,
    catalog: catalog.length ? catalog : state.catalog,
    source: 'snapshot',
    snapshotAsOf: btc?.[btc.length - 1]?.t ?? null,
    marketEpoch: state.marketEpoch + 1,
  };
}

function closedCandles(symbol: string, tf: Timeframe, now = exchangeNow()) {
  return candlesOf(symbol, tf).filter((c) => c.t + TF_MS[tf] <= now);
}

// 保留 2027 年 1 月（UTC）供单次独立验证，常规研究只回放此前数据。
function researchBars(symbol: string, tf: Timeframe) {
  return closedCandles(symbol, tf, Math.min(exchangeNow(), Date.UTC(2027, 0, 1)));
}

function barsOf(strat: Strategy): number {
  let n = 0;
  for (const symbol of strat.symbols) n += candlesOf(symbol, strat.timeframe).length;
  return n;
}

function runOne(id: string) {
  const found = strategyById(id);
  const strat = found ? liveStrategy(found) : undefined;
  if (!strat || strat.role === 'filter' || skipUiBacktest(strat, barsOf(strat))) return;
  const data: Record<string, Candle[]> = {};
  for (const s of strat.symbols) data[s] = researchBars(s, strat.timeframe);
  if (Object.values(data).every((rows) => rows.length < 30)) return;
  const funding: Record<string, FundingPoint[]> = {};
  for (const s of strat.symbols) {
    const f = fundingBook.get(s);
    if (f) funding[s] = f;
  }
  const specs = Object.fromEntries(strat.symbols.map((s) => [s, specOf(s)]));
  try {
    const pack = assessStrategy(strat, data, { specs, funding, slippage: slippage(), fee: paperLimits().takerFee });
    state = { ...state, lab: { ...state.lab, [id]: pack } };
  } catch (err) {
    console.error(err);
  }
}

function noteTakeProfit(account: PaperAccount) {
  const closed = account.trades[0];
  if (closed && closed.exitReason.includes('止盈')) {
    lastTakeProfit.set(closed.symbol, { side: closed.side, t: closed.closedAt });
  }
}

function scan(trade: boolean, only?: { symbol: string; tf: Timeframe }) {
  const logs: LogLine[] = [];
  const now = exchangeNow();
  if (state.logs.length === 0) {
    logs.push({
      id: `scan-${now}`,
      t: now,
      tag: 'SCAN',
      text: '实战模拟：按最近一根已收盘 K 线自动开平，不回放更早的历史，也不在软件里等待确认。',
    });
  }
  for (const strat of activeStrategies()) {
    if (strat.role === 'filter') continue;
    if (strat.id === PULSE || (only && strat.timeframe !== only.tf)) continue;
    const live = liveStrategy(strat);
    if(!state.account.positions.some(p=>p.strategyId===strat.id))continue;
 const mode = state.modes[strat.id] ?? strat.defaultMode;
    const tf = TF_MS[strat.timeframe];
    for (const symbol of strat.symbols) {
      if (only && symbol !== only.symbol) continue;
      const closed = closedCandles(symbol, strat.timeframe, now);
      const last = closed[closed.length - 1];
      if (!last || !(last.v > 0) || last.t + tf <= bootAt || last.t + 2 * tf <= now) continue;
      const key = `${strat.id}|${symbol}`;
      if (scanned.get(key) === last.t) continue;
      scanned.set(key, last.t);
      if (!trade) continue;
      const all: Record<string, Candle[]> = {};
      for (const s of strat.symbols) all[s] = candlesOf(s, strat.timeframe).filter((c) => c.t <= last.t);
      const pos = state.account.positions.find((p) => p.symbol === symbol && p.strategyId === strat.id);
      const decision = live.decide({
        symbol,
        candles: all[symbol] || [],
        all,
        params: live.params,
        recentEntries: (observeEntries.get(key) ?? []).filter((t) => last.t - t < 60 * 60 * 1000),
        position: pos && pos.strategyId === strat.id ? { side: pos.side, entry: pos.entry, openedAt: pos.openedAt, barsHeld: Math.max(1, Math.ceil((last.t + tf - pos.openedAt) / tf)) } : undefined,
      });
      if (strat.abandoned || (strat.id === 'm1_break' && mode !== 'running' && !decision.exit)) {
        if (decision.entry) {
          const marked = [...(observeEntries.get(key) ?? []), last.t].filter((t) => last.t - t < 60 * 60 * 1000);
          observeEntries.set(key, marked);
          logs.push({
            id: `ob-${key}-${last.t}`,
            t: now,
            tag: 'SIGNAL',
            text: `${strat.name} · ${symbol} 观察信号，未开仓：${decision.entry.reasons[0]}`,
          });
        }
        continue;
      }
      if (!decision.entry && !decision.exit) continue;
      if (decision.exit && pos && pos.strategyId === strat.id) {
        logs.push({ id: `ex-${key}-${last.t}`, t: now, tag: 'SIGNAL', text: `${strat.name} · ${symbol} ${decision.exit.reason}` });
        closeSymbol(symbol, decision.exit.reason, pos.id);
        continue;
      }
      if (strat.imported && decision.entry && mode !== 'running') {
        logs.push({
          id: `ob-${key}-${last.t}`,
          t: now,
          tag: 'SIGNAL',
          text: `${strat.name} · ${symbol} 观察信号，未开仓：${decision.entry.reasons[0]}`,
        });
      }
      if (!decision.entry || state.settings.pauseNew || mode !== 'running' || pos) continue;
      if (state.account.positions.some(p => p.symbol === symbol && p.side === decision.entry?.side)) continue;
      const tp = lastTakeProfit.get(symbol);
      const reverse = Boolean(tp && decision.entry.side !== tp.side && now - tp.t < tf);
      logs.push({
        id: `en-${key}-${last.t}`,
        t: now,
        tag: 'SIGNAL',
        text: `${strat.name} · ${symbol} ${decision.entry.side === 'long' ? '开多' : '开空'}：${decision.entry.reasons[0]}`,
      });
      waiting.set(key, { after: exchangeNow(), until: last.t + 2 * tf, reverse, draft: {
        symbol,
        side: decision.entry.side,
        type: 'market',
        price: null,
        trigger: null,
        qty: 0,
        stop: decision.entry.stop,
        target: decision.entry.target,
        fok: false,
        strategyId: strat.id,
        autoQty: true,
        reasons: decision.entry.reasons,
        signalAt: last.t + tf,
      } });
    }
  }
  if (logs.length) {
    state = { ...state, logs: [...logs, ...state.logs].slice(0, 300) };
    emit(true);
  }
}

async function refreshTickers() {
  try {
    const { data, ms } = await marketGet('/fapi/v1/ticker/24hr');
    const rows = parseTickers(data);
    if (catalogAt && exchangeNow() - catalogAt < 30 * 60_000 && rows.length) updateRanking(topUs(activeCatalog, rows));
    const known = new Set(state.catalog.map((s) => s.symbol));
    const tickers = { ...state.tickers };
    for (const row of rows) if (known.has(row.symbol)) tickers[row.symbol] = row;
    state = { ...state, tickers, latencyMs: Math.round(ms), source: 'live' };
    const quotes: Record<string, ReturnType<typeof snapFrom>> = {};
    const fresh = new Set(rows.filter(t => t.last > 0 && Number.isFinite(t.last)).map(t => t.symbol));
    for (const pos of state.account.positions) if (fresh.has(pos.symbol)) quotes[pos.symbol] = snapFrom(tickers[pos.symbol].last, null, exchangeNow());
    for (const order of state.account.orders) if (order.status === 'open' && fresh.has(order.symbol)) quotes[order.symbol] = snapFrom(tickers[order.symbol].last, null, exchangeNow());
    if (Object.keys(quotes).length) {
      const effect = onQuotes(state.account, quotes, Object.fromEntries(state.catalog.map((s) => [s.symbol, s])), slippage(), state.settings.pauseNew, buildCorr(), { ...paperLimits(), equity: accountEquity() },entryReady);
      if (effect.logs.length || effect.account !== state.account) pushEffects(effect.logs, effect.audit, effect.account);
    } else {
      const equity = accountEquity();
      state = { ...state, account: markEquity(state.account, exchangeNow(), equity) };
      emit(false);
    }
  } catch {
    if (state.source === 'loading') state = { ...state, source: 'snapshot' };
    emit(false);
  }
}

async function refreshDepth(symbol = state.chartSymbol) {
  if (!symbol) return;
  try {
    const { data, ms } = await marketGet(`/fapi/v1/depth?symbol=${symbol}&limit=20`);
    if (state.chartSymbol !== symbol) return;
    state = { ...state, depth: parseDepth(data), latencyMs: Math.round(ms), source: 'live' };
    emit(false);
  } catch {
    /* 没有盘口就留空，不编造 */
  }
}

export function loadChartCandles(symbol: string, tf: Timeframe) {
  void ensureKlines(symbol, tf);
}

const loading = new Set<string>();
const queue: (() => void)[] = [];
let activeLoads = 0;
async function ensureKlines(symbol: string, tf: Timeframe) {
  const key = symbol + '|' + tf;
  if (loading.has(key)) return;
  loading.add(key);
  if (activeLoads >= 3) await new Promise<void>(resolve => queue.push(resolve));
  else activeLoads++;
  try { await fetchSeries(symbol, tf); }
  finally {
    loading.delete(key);
    const next = queue.shift();
    if (next) next();
    else activeLoads--;
  }
}

async function fetchSeries(symbol: string, tf: Timeframe) {
  try {
    const limit = tf === '1m' ? 1500 : tf === '15m' ? 500 : tf === '1d' ? 500 : 1000;
    const rows = await fetchKlines(symbol, tf, limit);
    if (rows.length) {
      if (tf === '1m') mergeCandles(symbol, tf, rows);
      else putCandles(symbol, tf, rows);
      state = { ...state, marketEpoch: state.marketEpoch + 1, source: 'live' };
      emit(false);
      scan(true, { symbol, tf });
      if (reviewReady && state.review.items.some((item) => item.action === 'wait')) queueReview();
    }
  } catch {
    /* 继续用已有的快照 */
  }
}

async function refreshCatalog() {
  const id=networkId;
  const { data } = await marketGet('/fapi/v1/exchangeInfo').catch(e=>{
    if(id===networkId)catalogAt=0;
    throw e;
  });
  if(id!==networkId)return;
  const leverage = Object.fromEntries(state.catalog.map((s) => [s.symbol, s.maxLeverage]));
  const catalog = parseExchangeInfo(data, leverage, M1_SYMBOLS);
  if (!catalog.length){catalogAt=0;return;}
  catalogAt = exchangeNow();
  const held = state.catalog.filter(s => state.account.positions.some(p => p.symbol === s.symbol) &&
    !catalog.some(c => c.symbol === s.symbol));
  state = { ...state, catalog: [...catalog, ...held] };
  activeCatalog = catalog;
}
let activeCatalog: SymbolSpec[] = [];

async function refreshLive() {
  try {
    await refreshCatalog();
    await refreshTickers();
    const jobs: Promise<void>[] = [];
    const symbols = marketSymbols();
    for (const symbol of symbols) if (needsMinute(symbol)) jobs.push(ensureKlines(symbol, '1m'));
    for (const symbol of symbols) {
      jobs.push(ensureKlines(symbol, '1h'));
      jobs.push(ensureKlines(symbol, '4h'));
      jobs.push(ensureKlines(symbol, '1d'));
      jobs.push(ensureKlines(symbol, '15m'));
    }
    await Promise.all(jobs);
    await loadFunding();
  } catch {
    state = { ...state, source: 'snapshot' };
    emit(false);
  }
  reviewReady = true;
  queueReview();
}

async function loadFunding() {
  const tracked = [...state.account.positions, ...state.account.trades.filter(t => t.settlement)];
  const symbols = [...new Set([...marketSymbols(), ...rankedUs, ...tracked.map(p => p.symbol)])];
  await Promise.all(
    symbols.map(async (symbol) => {
      const cs = candlesOf(symbol, '4h');
      const opened = tracked.filter(p => p.symbol === symbol).sort((a,b) => a.openedAt - b.openedAt)[0]?.openedAt;
      const first = cs[0]?.t;
      if (first == null && opened == null) return;
      try {
        const from = Math.min(first ?? Infinity, opened ?? Infinity);
        const prev = fundingBook.get(symbol) ?? [];
        if (fundingBusy.has(symbol)) return;
        const start = prev.length && (fundingFrom.get(symbol) ?? Infinity) <= from ? Math.max(from, prev[prev.length - 1].t - 86_400_000) : from;
        fundingBusy.add(symbol);
        const rows = await fetchFunding(symbol, start, exchangeNow()).finally(() => fundingBusy.delete(symbol));
        if (start === from && rows.length) fundingFrom.set(symbol, from);
        if (rows.length) {
          const points = new Map(prev.map(p => [p.t, p]));
          for (const row of rows) if (row.markPrice || !points.has(row.t)) points.set(row.t, row);
          fundingBook.set(symbol, [...points.values()].sort((a, b) => a.t - b.t));
        }
      } catch {
        /* 资金费缺失时回测按 0 */
      }
    }),
  );
  const events = [...fundingBook.entries()].flatMap(([symbol, rows]) => rows.map((r) => ({ symbol, ...r })));
  if (events.length && tracked.length) {
    patch({ account: accrueFunding(state.account, events, () => 0) }, true);
  }
}

let reviewTimer = 0;
let reviewing = false;
let reviewAgain = false;
let reviewReady = false;
let reviewedStamp = '';

function historyStamp(): string {
  let n = 0;
  for (const strat of builtinPool()) {
    if (strat.role === 'filter') continue;
    for (const symbol of strat.symbols) n += candlesOf(symbol, strat.timeframe).length;
  }
  return String(n);
}

function reviewBacktestOptions() {
  const symbols = [...new Set(builtinPool().flatMap((s) => s.symbols))];
  const specs = Object.fromEntries(symbols.map((s) => [s, specOf(s)]));
  const funding: Record<string, FundingPoint[]> = {};
  for (const symbol of symbols) {
    const rows = fundingBook.get(symbol);
    if (rows?.length) funding[symbol] = rows;
  }
  return { specs, funding, slippage: slippage(), fee: paperLimits().takerFee };
}

function queueReview() {
  if (!reviewReady || reviewing) {
    if (reviewing) reviewAgain = true;
    return;
  }
  window.clearTimeout(reviewTimer);
  reviewTimer = window.setTimeout(beginReview, 800);
}

function beginReview() {
  if (reviewing) return;
  const now = exchangeNow();
  const waits = state.review.items.filter((item) => item.action === 'wait').map((item) => item.strategyId);
  const full = state.review.at == null || state.review.nextAt == null || now >= state.review.nextAt;
  const stamp = historyStamp();
  if (!full && waits.length > 0 && stamp === reviewedStamp) {
    reviewTimer = window.setTimeout(beginReview, 60 * 60 * 1000);
    return;
  }
  if (!full && waits.length === 0) {
    const delay = Math.max(1_000, (state.review.nextAt ?? now + WEEK_MS) - now);
    reviewTimer = window.setTimeout(beginReview, delay);
    return;
  }
  reviewedStamp = stamp;
  reviewing = true;
  const pool = builtinPool();
  const targets = (full ? pool : pool.filter((s) => waits.includes(s.id))).map((s) => s.id);
  const keepImported = importedModeMap();
  const carried = full ? [] : state.review.items.filter((item) => !waits.includes(item.strategyId));
  const produced: ReviewDecision[] = [];
  const modes = full ? { ...defaultModes } : { ...state.modes };
  const overrides = { ...state.paramOverrides };
  const opts = reviewBacktestOptions();
  let index = 0;
  const step = () => {
    if (index >= targets.length) {
      finishReview(full, carried, produced, modes, overrides, keepImported);
      return;
    }
    const strat = strategyById(targets[index]);
    index += 1;
    if (!strat) {
      window.setTimeout(step, 0);
      return;
    }
    const live = withParams(strat, overrides[strat.id] || {});
    const data: Record<string, Candle[]> = {};
    for (const symbol of live.symbols) data[symbol] = researchBars(symbol, live.timeframe);
    let decision: ReviewDecision;
    const heavy = skipUiBacktest(strat, Object.values(data).reduce((sum, rows) => sum + rows.length, 0));
    try {
      decision = heavy
        ? {
            strategyId: strat.id,
            action: strat.defaultMode === 'running' ? 'wait' : 'observe',
            reason: strat.abandoned
              ? '回测后应放弃，只观察。界面里不再重跑这段样本。'
              : '自动复盘不重跑该策略，保留手动选择的模拟状态。',
            param: null,
            params: { ...live.params },
            recent: null,
            held: null,
          }
        : reviewStrategy(live, data, opts);
    } catch (err) {
      console.error(err);
      decision = {
        strategyId: strat.id,
        action: 'wait',
        reason: '这次评估没有完成，下次再试',
        param: null,
        params: { ...live.params },
        recent: null,
        held: null,
      };
    }
    produced.push(decision);
    if (strat.role !== 'filter') {
      if (strat.defaultMode !== 'running') modes[strat.id] = strat.defaultMode;
      else if (decision.action === 'pause') modes[strat.id] = 'observe';
      else if (decision.action === 'keep' || decision.action === 'change') modes[strat.id] = 'running';
    }
    if (decision.action === 'change' && decision.param) {
      const key = decision.param.key;
      const value = decision.param.to;
      if (sanitizeOverrides({ [strat.id]: { ...(overrides[strat.id] || {}), [key]: value } })[strat.id]) {
        overrides[strat.id] = { ...(overrides[strat.id] || {}), [key]: value };
      }
    }
    window.setTimeout(step, 0);
  };
  window.setTimeout(step, 0);
}

function finishReview(
  full: boolean,
  carried: ReviewDecision[],
  produced: ReviewDecision[],
  modes: Record<string, StrategyMode>,
  overrides: Record<string, Record<string, number>>,
  keepImported: Record<string, StrategyMode>,
) {
  for (const [id, mode] of Object.entries({ ...keepImported, ...importedModeMap() })) modes[id] = mode;
  const order = new Map(STRATEGIES.map((s, i) => [s.id, i]));
  const items = [...carried, ...produced].sort((a, b) => (order.get(a.strategyId) ?? 0) - (order.get(b.strategyId) ?? 0));
  const now = exchangeNow();
  const anyReal = items.some((item) => item.action === 'keep' || item.action === 'pause' || item.action === 'change');
  const nextAt = !full && state.review.nextAt && state.review.nextAt > now
    ? state.review.nextAt
    : anyReal
      ? now + WEEK_MS
      : now + 60 * 60 * 1000;
  const changed = produced.some((item) => item.action !== 'wait');
  let logs = state.logs;
  if (full || changed) {
    const count = (action: ReviewDecision['action']) => items.filter((item) => item.action === action).length;
    const line: LogLine = {
      id: `review-${now}`,
      t: now,
      tag: 'SCAN',
      text: `自动复盘：继续运行 ${count('keep')}，暂停开新仓 ${count('pause')}，参数已改 ${count('change')}，观察 ${count('observe')}，等待数据 ${count('wait')}`,
    };
    logs = [line, ...logs].slice(0, 300);
  }
  for (const s of STRATEGIES) if (manualRun(s.id)) modes[s.id] = state.modes[s.id] ?? 'observe';
  for (const id of state.manualObserve) modes[id] = 'observe';
  state = {
    ...state,
    modes,
    paramOverrides: sanitizeOverrides(overrides),
    review: { at: full ? now : state.review.at ?? now, nextAt, items },
    logs,
  };
  reviewing = false;
  emit(true);
  if (reviewAgain) {
    reviewAgain = false;
    queueReview();
    return;
  }
  reviewTimer = window.setTimeout(beginReview, Math.max(1_000, nextAt - now));
}

export async function testConnection(): Promise<string> {
  try {
    await syncTime(2);
    const { ms, host } = await marketGet('/fapi/v1/ping');
    state = { ...state, latencyMs: Math.round(ms), source: 'live' };
    emit(false);
    return `公开行情可达，${Math.round(ms)} ms（${host.includes('www.binance.com') ? '网页网关' : 'fapi'}）`;
  } catch (err) {
    return err instanceof Error ? err.message : '连接失败';
  }
}

const recentBook = new Map<string, MarketSnap>();
const pendingBooks = new Map<string, MarketSnap>();
const pendingKlines = new Map<string, { tf: Timeframe; candle: Candle; closed: boolean }>();
const scaleMute = new Map<string, number>();
let flushFrame = 0;
let scanTimer = 0;
const scanKeys = new Set<string>();
let marketStream: PublicStream | null = null;

function streamSymbols(): string[] {
  return [
    ...new Set([
      state.chartSymbol,
      ...state.watch,
      ...(deletedIds.includes(PULSE) ? [] : rankedUs),
      ...activeStrategies().filter((s) => s.role !== 'filter').flatMap((s) => s.symbols),
      ...state.account.positions.map((p) => p.symbol),
    ]),
  ].filter(Boolean);
}

function upsertCandle(symbol: string, tf: Timeframe, candle: Candle) {
  const key = `${symbol}|${tf}`;
  const rows = candleBook.get(key) ? [...(candleBook.get(key) as Candle[])] : [];
  const at = rows.findIndex((c) => c.t === candle.t);
  if (at >= 0) rows[at] = candle;
  else {
    rows.push(candle);
    rows.sort((a, b) => a.t - b.t);
    const cap = tf === '1m' ? 30_000 : 1500;
    if (rows.length > cap) rows.splice(0, rows.length - cap);
  }
  candleBook.set(key, rows);
}

function queueScan(symbol: string, tf: Timeframe) {
  scanKeys.add(`${symbol}|${tf}`);
  if (scanTimer) return;
  scanTimer = window.setTimeout(() => {
    scanTimer = 0;
    const keys = [...scanKeys];
    scanKeys.clear();
    for (const key of keys) {
      const [symbol, tf] = key.split('|') as [string, Timeframe];
      scan(true, { symbol, tf });
    }
  }, 0);
}

function applyLiveBooks() {
  if (!pendingBooks.size && !pendingKlines.size) return;
  const quotes = Object.fromEntries([...pendingBooks].filter(([, b]) => {
    const age = exchangeNow() - b.now;
    return age >= 0 && age < 3000;
  }));
  pendingBooks.clear();
  const klines = [...pendingKlines.values()];
  const klineKeys = [...pendingKlines.keys()];
  pendingKlines.clear();
  let latency: number | null = state.latencyMs;
  for (const snap of Object.values(quotes)) {
    if (snap.now) latency = Math.max(0, exchangeNow() - snap.now);
  }
  const tickers = { ...state.tickers };
  for (const [symbol, snap] of Object.entries(quotes)) {
    const mid = snap.bid != null && snap.ask != null ? (snap.bid + snap.ask) / 2 : snap.last;
    const prev = tickers[symbol];
    tickers[symbol] = {
      symbol,
      last: mid,
      changePct: prev?.changePct ?? 0,
      high: prev?.high ?? mid,
      low: prev?.low ?? mid,
      quoteVolume: prev?.quoteVolume ?? 0,
    };
  }
  state = { ...state, tickers, latencyMs: latency, feed: networkInfo().ok ? 'push' : 'down', source: 'live' };
  if (Object.keys(quotes).length && (state.account.positions.length || state.account.orders.some((o) => o.status === 'open'))) {
    const specs = Object.fromEntries(state.catalog.map((s) => [s.symbol, s]));
    const effect = onQuotes(state.account, quotes, specs, slippage(), state.settings.pauseNew, buildCorr(), { ...paperLimits(), equity: accountEquity() },entryReady);
    let account = effect.account;
    const logs = [...effect.logs];
    const audit = [...effect.audit];
    for (const pos of account.positions) {
      const symbol = pos.symbol;
      const snap = quotes[symbol];
      if (!snap) continue;
      const px = pos.side === 'long' ? snap.bid ?? snap.last : snap.ask ?? snap.last;
      const action = liveScaleAction(pos, px);
      if (!action || !pos.strategyId || manualRun(pos.strategyId)) continue;
      if (action === 'add' && !entryReady(symbol))continue;
      if (action === 'add' && pos.strategyId &&
          (deletedIds.includes(pos.strategyId) || state.modes[pos.strategyId] !== 'running')) continue;
      const muted = scaleMute.get(pos.id) ?? 0;
      if (muted > exchangeNow()) continue;
      const env = {
        positionId: pos.id,
        spec: specOf(symbol),
        snap,
        pauseNew: state.settings.pauseNew,
        corr: buildCorr(),
        slippage: slippage(),
        ...paperLimits(),
        equity: markToMarket(account, (p) => (p.symbol === symbol ? px : lastPrice(p.symbol) || p.entry)),
        fundingRate: fundingBook.get(symbol)?.at(-1)?.rate ?? null,
      };
      const scaled = action === 'reduce' ? reducePosition(account, symbol, env) : addToPosition(account, symbol, env);
      account = scaled.account;
      logs.push(...scaled.logs);
      audit.push(...scaled.audit);
      if (!scaled.ok) scaleMute.set(pos.id, exchangeNow() + 60_000);
    }
    if (logs.length) pushEffects(logs, audit, account);
    else state = { ...state, account };
  }
  let candleChanged = false;
  klineKeys.forEach((key, i) => {
    const row = klines[i];
    const symbol = key.split('|')[0];
    upsertCandle(symbol, row.tf, row.candle);
    candleChanged = true;
    if (row.closed) queueScan(symbol, row.tf);
  });
  if (candleChanged) state = { ...state, marketEpoch: state.marketEpoch + 1 };
  emit(false);
}

function scheduleFlush() {
  if (flushFrame) return;
  flushFrame = window.setTimeout(() => {
    flushFrame = 0;
    applyLiveBooks();
  }, 100);
}

function ensureMarketStream() {
  if (!routeReady) return;
  if (!marketStream) {
    marketStream = startPublicStream({
      now: exchangeNow,
      onBook: (symbol, bid, ask, eventTime, bidQty, askQty) => {
        const snap = { last: (bid + ask) / 2, bid, ask, bidQty, askQty, now: eventTime };
        if (Number.isFinite(eventTime) && eventTime > (lastReceived.get(symbol) ?? 0)) lastReceived.set(symbol, eventTime);
        if (eventTime <= (recentBook.get(symbol)?.now ?? 0) || !validBook(snap, exchangeNow())) return;
        latestEvent = Math.max(latestEvent, eventTime);
        freshBookAt = performance.now();
        recentBook.set(symbol, snap);
        matchSignals(symbol, snap);
        scanPulse(symbol, snap);
        pendingBooks.set(symbol, snap);
        scheduleFlush();
      },
      onKline: (symbol, interval, candle, closed, eventTime) => {
        pendingKlines.set(`${symbol}|${interval}|${candle.t}`, { tf: interval, candle, closed });
        if (closed && candle.v > 0 && eventTime <= exchangeNow() && exchangeNow() - eventTime < 3000 && !pendingBooks.has(symbol) && !state.account.positions.some(p => p.symbol === symbol && p.strategyId === PULSE)) pendingBooks.set(symbol, { last: candle.c, bid: candle.c, ask: candle.c, bidQty: 0, askQty: 0, now: eventTime });
        scheduleFlush();
      },
      onStatus: (mode, reason) => {
        if (mode === 'down') {
          invalidateBooks();
          reconnects++;
          streamNote = (reason ?? '断流') + '，重连中';
          if (reason === '行情积压') void syncTime(2);
        }
        state = { ...state, feed: mode === 'push' ? 'push' : 'down' };
        emit(false);
      },
    });
  }
  marketStream.setSymbols(streamSymbols());
}

let started = false;
let bootAt = 0;
const fundingBusy = new Set<string>();
const fundingFrom = new Map<string, number>();

export async function boot() {
  if (started) return;
  started = true;
  bootAt = exchangeNow();
  hydrate(localStorage.getItem('qw.v1'));
  const fromDisk = desktop()?.loadState?.();
  if (fromDisk) hydrate(fromDisk);
  window.addEventListener('beforeunload', saveNow);
  window.addEventListener('hashchange', () => patch({ view: readHash() }));
  try {
    await loadSnapshot();
  } catch (err) {
    console.error(err);
  }
  state = { ...state, ready: true };
  emit(false);
  document.body.dataset.ready = '1';
  publishLimits();
  await applyProxy(state.settings.proxy);
  if (routeReady) {
    void refreshLive();
    void refreshDepth(state.chartSymbol);
  }
  window.setInterval(() => void syncTime(clock.sample ? 1 : 2), 30_000);
  window.setInterval(() => {
    const now = exchangeNow();
    for (const [k, pending] of waiting) if (now >= pending.until) waiting.delete(k);
    if (rankedUs.length && now - rankedAt >= 120_000) updateRanking([]);
    patch({ clock: now, feed: networkInfo().ok ? 'push' : 'down' });
  }, 1000);
  window.setInterval(() => {
    if (routeReady && state.feed !== 'push') void refreshTickers();
  }, 12_000);
  window.setInterval(() => {
    if (state.feed === 'push') void refreshTickers();
  }, 60_000);
  window.setInterval(() => void refreshDepth(), 3_000);
  window.setInterval(() => void loadFunding(), 5 * 60_000);
  window.setInterval(() => void refreshCatalog().then(refreshTickers).catch(() => {}), 10 * 60_000);
  window.setInterval(() => {
    if (loading.size || networkInfo().ok) return;
    const symbols = new Set<string>([state.chartSymbol, ...marketSymbols()]);
    for (const symbol of symbols) {
      if (needsMinute(symbol)) void ensureKlines(symbol, '1m');
      void ensureKlines(symbol, '15m');
      void ensureKlines(symbol, '1h');
      void ensureKlines(symbol, '4h');
    }
  }, 60_000);
}

export function tradeKey(trade: ClosedTrade): string {
  return `${trade.source}:${trade.id}`;
}

export function allReviewTrades(): ClosedTrade[] {
  const backtest = state.lab[state.labId]?.result.trades ?? [];
  return [...state.account.trades, ...[...backtest].reverse()];
}

export function reviewTrade(): ClosedTrade | null {
  const rows = allReviewTrades();
  if (!rows.length) return null;
  return rows.find((t) => tradeKey(t) === state.reviewKey) || rows[0];
}

function marketSymbols(): string[] {
  return [...new Set([
    ...state.watch,
    ...activeStrategies().flatMap((s) => s.symbols),
    ...state.account.positions.map((p) => p.symbol),
  ])];
}

function needsMinute(symbol: string): boolean {
  return activeStrategies().some((s) => s.id !== PULSE && s.timeframe === '1m' && s.symbols.includes(symbol));
}

export function strategies(): Strategy[] {
  return activeStrategies();
}

export { STARTING_WALLET };


