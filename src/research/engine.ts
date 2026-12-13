import {
  Flow,
  Trial,
  parseQuote,
  parseTrade,
  coins,
  key,
  sample,
  type Limits,
  type Quote,
  type Row,
} from './core';
import { openArchive } from './archive';
import { Pulse, PULSE_SYMBOLS, topUs } from '../engine/pulse';
import { probe, consensus, targets, entryGate, type Probe, type Health } from './sources';
import { ExchangeClock } from '../engine/feedHealth';
import { accrueFunding, type MarketSnap } from '../engine/paper';
import { marketGet, parseExchangeInfo, parseTickers, fetchFunding } from '../engine/market';
import type { SymbolSpec } from '../engine/types';

import { processHistory } from './parallel';
import { Monitor, reserved, type Analysis } from './analysis';
let monitor = new Monitor();
let board: Analysis['board'],
  busy = false,
  error = '',
  nextRun = 0;
const host = (window as any).labHost;
const clock = new ExchangeClock();
const started = Date.now();
let generation = 0,
  reference = '',
  catalog = '等待合约信息',
  syncing = false;
let probes: Probe[] = targets.map(([name]) => ({ name, state: '等待检测' }));
let anchor = 0;
const traffic = new Map<string, { count: number; retry: number; last: number }>();
function resetSignals() {
  monitor = new Monitor();
  pulses.clear();
  marks.clear();
  flows.clear();
  quotes.clear();
  for (const t of trials) t.pending.clear();
}
function checkClock() {
  if (!clock.sample) return;
  const wall = Date.now();
  if (
    wall < clock.sample.at ||
    wall - clock.sample.at > 75000 ||
    Math.abs(wall - performance.now() - anchor) > 250
  ) {
    clock.sample = undefined;
    reference = '';
    resetSignals();
  }
}
function gate() {
  return entryGate(
    reference,
    rankedAt,
    Date.now(),
    limits.pauseNew,
    status['永续'] === '在线' &&
      [...marks.values()].some((m) => clock.now() - m.now < 3000 && clock.now() >= m.now),
  );
}
function health(): Health {
  return {
    probes,
    reference,
    catalog,
    gate: fault || gate(),
    links: Object.entries(status).map(([id, state]) => {
      const t = traffic.get(id)!;
      return {
        id,
        status: state,
        count: t.count,
        retry: t.retry,
        age: t.last ? Math.round(performance.now() - t.last) : undefined,
      };
    }),
  };
}
let limits: Limits = {
  pauseNew: true,
  takerFeeBps: 5,
  slippageBps: 2,
  maxMargin: 0,
  leverageMin: 1,
  leverageMax: 1,
};
const quotes = new Map<string, Quote>(),
  flows = new Map<string, Flow>(),
  marks = new Map<string, MarketSnap>();
const pulses = new Map<string, Pulse>(),
  specs = new Map<string, SymbolSpec>();
const links = new Map<string, () => void>();
const status: Record<string, string> = {};
let universe: string[] = [...PULSE_SYMBOLS],
  listed: string[] = [];
let rankedAt = 0,
  raw = 0,
  dropped = 0,
  free = 0,
  stopped = false,
  writing = false,
  fault = '',
  funding = '尚未结算';
let queue: Row[] = [];
let persisted = 0;
const db = await openArchive().catch((e) => {
  host.send({ error: '数据库无法打开 ' + String(e) });
  throw e;
});
const trials = [new Trial(false, db.snapshot.accounts[0]), new Trial(true, db.snapshot.accounts[1])];
function buffer(row: Row) {
  if (queue.length < 100000 && !fault) queue.push(row);
  else {
    dropped++;
    if (!fault) {
      fault = '写入队列已满，已暂停采集';
      halt();
    }
  }
}
function accept(q: Quote) {
  const id = key(q.symbol, q.venue);
  const prev = quotes.get(id);
  if (prev && q.event && prev.event >= q.event) return;
  q.calibrated = !!clock.sample;
  monitor.add(q);
  quotes.set(id, q);
  buffer(q);
  if (
    q.venue !== 0 ||
    !specs.has(q.symbol) ||
    !clock.sample ||
    q.received - q.event >= 3000 ||
    q.event > q.received
  )
    return;
  const p = pulses.get(q.symbol) ?? new Pulse();
  pulses.set(q.symbol, p);
  const { snap, signal } = sample(p, q, q.received, limits);
  marks.set(q.symbol, snap);
  const eligible = !fault && !gate() && listed.includes(q.symbol);
  for (const trial of trials) {
    const flow = flows.get(q.symbol);
    const last = flow?.rows.at(-1)?.event ?? 0;
    trial.step(
      specs.get(q.symbol)!,
      snap,
      q.received,
      signal,
      flows.get(q.symbol),
      limits,
      marks,
      eligible &&
        (!trial.filtered || (status['成交'] === '在线' && last <= q.received && q.received - last < 3000)),
    );
  }
}
function socket(id: string, url: string, subscribe: object | null, venue: number) {
  let ws: WebSocket | undefined,
    closed = false,
    retry = 1000,
    timer = 0,
    last = 0;
  const stats = traffic.get(id) ?? { count: 0, retry: 0, last: 0 };
  traffic.set(id, stats);
  function connect() {
    if (closed || stopped || fault) return;
    status[id] = '连接中';
    const client = new WebSocket(url);
    ws = client;
    last = Date.now();
    client.onopen = () => {
      if (closed || client !== ws || stopped || fault) return;
      if (subscribe) client.send(JSON.stringify(subscribe));
      status[id] = '等待数据';
    };
    client.onmessage = (e) => {
      if (closed || client !== ws || stopped || fault) return;
      if (e.data === 'pong') return;
      let msg: any;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      raw += new TextEncoder().encode(e.data).length;
      checkClock();
      const now = clock.now();
      if (msg.event === 'error' || msg.type === 'error' || msg.success === false || msg.code < 0) {
        status[id] = '订阅失败';
        client.close();
        return;
      }
      if (venue === -1) {
        const t = parseTrade(msg, now);
        if (!t) return;
        const flow = flows.get(t.symbol) ?? new Flow();
        flows.set(t.symbol, flow);
        if (flow.add(t)) buffer(t);
      } else {
        const q = parseQuote(venue, msg, now);
        if (!q) return;
        accept(q);
      }
      last = Date.now();
      retry = 1000;
      stats.count++;
      stats.last = performance.now();
      status[id] = '在线';
    };
    client.onclose = () => {
      if (closed || stopped || fault || ws !== client) return;
      stats.retry++;
      status[id] = '重连中';
      if (venue === 0) {
        pulses.clear();
        marks.clear();
        for (const t of trials) t.pending.clear();
      }
      if (venue === -1) {
        flows.clear();
        trials[1].pending.clear();
      }
      timer = window.setTimeout(connect, retry);
      retry = Math.min(30000, retry * 2);
    };
  }
  const watch = window.setInterval(() => {
    if (!ws) return;
    if (Date.now() - last > 20000) {
      if (ws.readyState < 2) {
        status[id] = '等待超时';
        ws.close();
      }
    } else if (ws.readyState === 1 && venue === 3) ws.send(JSON.stringify({ op: 'ping' }));
    else if (ws.readyState === 1 && venue === 2) ws.send('ping');
  }, 10000);
  links.set(id, () => {
    closed = true;
    status[id] = '已停止';
    clearTimeout(timer);
    clearInterval(watch);
    ws?.close();
  });
  connect();
}
function binance(symbols: string[]) {
  for (const id of ['永续', '成交']) links.get(id)?.();
  const combined = (tag: string) => symbols.map((s) => s.toLowerCase() + '@' + tag).join('/');
  socket('永续', 'wss://fstream.binance.com/public/stream?streams=' + combined('depth5'), null, 0);
  socket('成交', 'wss://fstream.binance.com/market/stream?streams=' + combined('aggTrade'), null, -1);
}
function external() {
  socket('币安现货', 'wss://stream.binance.com:443/stream?streams=btcusdt@depth5/ethusdt@depth5', null, 1);
  socket(
    'OKX',
    'wss://ws.okx.com:8443/ws/v5/public',
    { op: 'subscribe', args: ['BTC-USDT', 'ETH-USDT'].map((instId) => ({ channel: 'books5', instId })) },
    2,
  );
  socket(
    'Bybit',
    'wss://stream.bybit.com/v5/public/spot',
    { op: 'subscribe', args: coins.map((s) => 'orderbook.1.' + s) },
    3,
  );
  socket(
    'Coinbase',
    'wss://ws-feed.exchange.coinbase.com',
    { type: 'subscribe', product_ids: ['BTC-USD', 'ETH-USD'], channels: ['ticker'] },
    4,
  );
}
async function calibrate() {
  if (syncing) return;
  syncing = true;
  const version = generation;
  try {
    const result = await Promise.all(targets.map((_, i) => probe(i)));
    if (version !== generation || stopped) return;
    probes = result;
    const vote = consensus(probes, Date.now());
    if (
      reference !== (vote?.reference ?? '') ||
      Math.abs((clock.sample?.offset ?? 0) - (vote?.sample.offset ?? 0)) > 250
    )
      resetSignals();
    reference = vote?.reference ?? '';
    clock.sample = vote?.sample;
    anchor = Date.now() - performance.now();
    if (!vote) for (const t of trials) t.pending.clear();
  } finally {
    if (version === generation) syncing = false;
  }
}
async function refresh() {
  const version = generation;
  try {
    const contracts = parseExchangeInfo((await marketGet('/fapi/v1/exchangeInfo')).data, {});
    const tickers = parseTickers((await marketGet('/fapi/v1/ticker/24hr')).data);
    if (version !== generation || stopped || fault) return;
    if (!contracts.length || !tickers.length) throw Error('合约或成交额为空');
    catalog = '已更新';
    updateUniverse(contracts, tickers);
  } catch (e) {
    if (version !== generation || stopped) return;
    rankedAt = 0;
    catalog = String(e).includes('451') ? 'HTTP 451' : String(e).includes('403') ? 'HTTP 403' : '合约或排名不可用';
    for (const t of trials) t.pending.clear();
  }
}
function updateUniverse(catalog: SymbolSpec[], tickers: ReturnType<typeof parseTickers>) {
  for (const spec of catalog) specs.set(spec.symbol, spec);
  listed = [...PULSE_SYMBOLS, ...topUs(catalog, tickers)].filter((s) => catalog.some((c) => c.symbol === s));
  rankedAt = Date.now();
  const next = [...new Set([...listed, ...trials.flatMap((t) => t.account.positions.map((p) => p.symbol))])];
  if ([...next].sort().join() !== [...universe].sort().join()) binance(next);
  universe = next;
}
async function settle() {
  const tracked = trials.flatMap((t) => [...t.account.positions, ...t.account.trades]);
  let missing = false;
  for (const symbol of new Set(tracked.map((p) => p.symbol))) {
    const from = Math.min(...tracked.filter((p) => p.symbol === symbol).map((p) => p.openedAt));
    const rows = await fetchFunding(symbol, from, clock.now());
    if (stopped) return;
    missing ||= rows.some((r) => !r.markPrice);
    const events = rows.map((r) => ({ ...r, symbol }));
    for (const t of trials) t.account = accrueFunding(t.account, events, () => 0);
  }
  funding = missing ? '缺结算价' : '仅计已取记录';
}
function halt() {
  for (const close of links.values()) close();
  for (const t of trials) t.switch(false);
}
async function flush() {
  if (writing || fault) return;
  writing = true;
  try {
    free = await host.disk();
    if (free < 1024 ** 3 || db.snapshot.bytes >= 5 * 1024 ** 3) {
      fault = '磁盘可用空间低于 1 GB 或压缩记录达到 5 GB，采集已暂停';
      return;
    }
    const batch = queue;
    queue = [];
    await db.save(
      batch,
      trials.map((t) => t.account),
    );
    persisted += batch.length;
    if (!stopped && db.snapshot.rows && Date.now() >= nextRun) {
      nextRun = Date.now() + 60000;
      void analyze(Date.now() + 1);
    }
  } catch (e) {
    fault = '写入失败，采集已暂停 ' + String(e);
  } finally {
    writing = false;
    if (fault) halt();
  }
}
async function analyze(end: number) {
  if (busy || stopped) return;
  const start = end - 600000;
  if (reserved(start) || reserved(end - 1)) {
    board = undefined;
    error = '2027 年 1 月为保留期，暂停回放';
    return;
  }
  busy = true;
  error = '';
  try {
    const output = await processHistory(
      (visit) => db.scan(start, end, visit, () => stopped),
      limits.takerFeeBps,
      limits.slippageBps,
      () => stopped,
    );
    board = { start, end, ...output };
  } catch (e) {
    error = '回放失败 ' + String(e);
  } finally {
    busy = false;
  }
}
function report() {
  checkClock();
  const now = clock.now();
  const { rows, bytes, first, last } = db.snapshot;
  host.send({
    now,
    started,
    rows,
    bytes,
    first,
    last,
    persisted,
    raw,
    dropped,
    free,
    fault,
    funding,
    status,
    health: health(),
    analysis: {
      ...monitor.summary(universe),
      rtt: clock.sample?.rtt,
      offset: clock.sample?.offset,
      board,
      busy,
      error,
    },
    calibrated: Boolean(clock.sample),
    paused: limits.pauseNew,
    universe,
    ranked: Date.now() - rankedAt < 120000,
    quotes: [...quotes.values()].filter((q) => universe.includes(q.symbol)),
    flow: universe.map((symbol) => ({ symbol, ...(flows.get(symbol) ?? new Flow()).stats(now) })),
    trials: trials.map((t) => ({
      run: t.run,
      note: t.note,
      wallet: t.account.wallet,
      positions: t.account.positions,
      trades: t.account.trades.slice(0, 400),
    })),
  });
}
host.hear(async (cmd: any) => {
  if (cmd.settings) {
    limits = cmd.settings;
    if (limits.pauseNew) for (const t of trials) t.pending.clear();
  }
  if (cmd.action === 'analyze') {
    nextRun = Date.now() + 60000;
    void analyze(cmd.end || Date.now() + 1);
  }
  if (cmd.action === 'trial' && !fault && trials[cmd.index]) trials[cmd.index].switch(cmd.on === true && !gate());
  if (cmd.action === 'replay') {
    try {
      host.send({ replay: await db.replay(cmd.start, cmd.symbol), id: cmd.id });
    } catch {
      host.send({ replay: [], id: cmd.id, error: '回放读取失败' });
    }
    return;
  }
  if (cmd.action === 'diagnose' && !stopped && !fault && !syncing) {
    await calibrate();
    await refresh();
  }
  if (cmd.action === 'reconnect' && !fault && !stopped) {
    halt();
    generation++;
    syncing = false;
    clock.sample = undefined;
    reference = '';
    rankedAt = 0;
    catalog = '重新检测中';
    probes = targets.map(([name]) => ({ name, state: '等待检测' }));
    void calibrate();
    void refresh();
    monitor = new Monitor();
    flows.clear();
    marks.clear();
    quotes.clear();
    pulses.clear();
    external();
    binance(universe);
  }
  if (cmd.action === 'stop') {
    stopped = true;
    halt();
    while (writing) await new Promise((r) => setTimeout(r, 20));
    await flush();
    host.send({ done: true });
    return;
  }
  report();
});
host.send({ ready: true });
if (!((await host.disk()) >= 1024 ** 3)) fault = '存储空间不足';
if (!fault && !stopped) {
  external();
  binance(universe);
  const periodic = (fn: () => Promise<void>, ms: number) => {
    const run = async () => {
      if (stopped || fault) return;
      try {
        await fn();
      } catch {
        if (fn === settle) funding = '读取失败';
      }
      if (!stopped) setTimeout(run, ms);
    };
    void run();
  };
  periodic(calibrate, 30000);
  periodic(refresh, 60000);
  periodic(settle, 300000);
}
window.setInterval(() => {
  if (!stopped) report();
}, 1000);
window.setInterval(() => {
  if (!stopped) void flush();
}, 2000);
