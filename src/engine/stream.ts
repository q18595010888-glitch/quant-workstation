import { bestLevels, feedProblem } from './feedHealth';
import { M1_SYMBOLS } from './strategies';
import type { Candle, Timeframe } from './types';

/** 只连接币安 U 本位公开行情流。不订阅用户数据，也不发送下单。 */
export function allowedStreamUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'wss:') return false;
  if (u.username || u.password) return false;
  return u.host === 'fstream.binance.com' && ['/public/stream', '/market/stream'].includes(u.pathname) && !u.search && !u.hash;
}

export const STREAM_URLS = ['wss://fstream.binance.com/public/stream', 'wss://fstream.binance.com/market/stream'];

const INTERVALS: Timeframe[] = ['1m', '15m', '1h', '4h', '1d'];
const SLOW_INTERVALS: Timeframe[] = ['15m', '1h', '4h', '1d'];
const M1_STREAM = new Set<string>(M1_SYMBOLS);

export function streamNames(symbols: string[]): string[] {
  const names: string[] = [];
  for (const symbol of symbols) {
    const s = symbol.toLowerCase();
    if (!/^[a-z0-9]+$/.test(s)) continue;
    names.push(`${s}@depth5`);
    for (const tf of SLOW_INTERVALS) names.push(`${s}@kline_${tf}`);
    if (M1_STREAM.has(symbol)) names.push(`${s}@kline_1m`);
  }
  return names;
}

export interface StreamHandlers {
  onBook: (symbol: string, bid: number, ask: number, eventTime: number, bidQty: number, askQty: number) => void;
  onKline: (symbol: string, interval: Timeframe, candle: Candle, closed: boolean, eventTime: number) => void;
  now: () => number;
  onStatus: (mode: 'push' | 'down', reason?: string) => void;
}

export interface PublicStream {
  stop: () => void;
  setSymbols: (symbols: string[]) => void;
}

export function startPublicStream(handlers: StreamHandlers): PublicStream {
  const feeds = STREAM_URLS.map((url, i) => openFeed(handlers, url, i === 0));
  return {
    setSymbols: symbols => feeds.forEach(f => f.setSymbols(symbols)),
    stop: () => feeds.forEach(f => f.stop()),
  };
}

function openFeed(handlers: StreamHandlers, url: string, book: boolean): PublicStream {
  let stopped = false;
  let symbols: string[] = [];
  let ws: WebSocket | null = null;
  let retry = 1000;
  let reconnectTimer = 0;
  let subscribed: string[] = [];

  let receivedAt = 0;
  let freshAt = 0;
  function fail(socket: WebSocket, reason: string) {
    if (stopped || socket !== ws) return;
    ws = null;
    socket.onmessage = socket.onclose = socket.onopen = null;
    socket.close();
    if (book) handlers.onStatus('down', reason);
    scheduleReconnect();
  }
  const watchdog = window.setInterval(() => {
    if (!ws || stopped) return;
    const now = performance.now();
    const reason = ws.readyState === WebSocket.OPEN
      ? feedProblem(now, receivedAt, freshAt)
      : now - receivedAt > 12_000 ? '连接超时' : '';
    if (reason) fail(ws, reason);
  }, 1000);

  const connect = () => {
    if (stopped) return;
    if (!allowedStreamUrl(url)) return;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      scheduleReconnect();
      return;
    }
    ws = socket;
    receivedAt = freshAt = performance.now();
    socket.onopen = () => {
      if (ws !== socket || stopped) return;
      receivedAt = freshAt = performance.now();
      subscribed = [];
      sendSubscribe();
    };
    socket.onmessage = (ev) => {
      if (socket !== ws || stopped) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      const data = (msg.data as Record<string, unknown> | undefined) || msg;
      if (msg.code != null) return fail(socket, '订阅失败');
      const event = String(data.e || '');
      const eventTime = Number(data.E);
      if (!Number.isSafeInteger(eventTime) || data.st === 2) return;
      const age = handlers.now() - eventTime;
      if (book && event === 'depthUpdate') {
        const top = bestLevels(data);
        const symbol = String(data.s || '');
        if (!top || !symbols.includes(symbol)) return;
        receivedAt = performance.now();
        if (age >= 0 && age < 3000) {
          freshAt = receivedAt;
          retry = 1000;
        }
        handlers.onBook(symbol, top.b, top.a, eventTime, top.B, top.A);
      } else if (!book && event === 'kline') {
        receivedAt = performance.now();
        if (age < 0 || age >= 3000) return;
        freshAt = receivedAt;
        retry = 1000;
        const k = data.k as Record<string, unknown> | undefined;
        if (!k) return;
        const interval = String(k.i || '') as Timeframe;
        if (!INTERVALS.includes(interval)) return;
        const tb = Number(k.V);
        const candle: Candle = {
          t: Number(k.t),
          o: Number(k.o),
          h: Number(k.h),
          l: Number(k.l),
          c: Number(k.c),
          v: Number(k.v),
          ...(Number.isFinite(tb) ? { tb } : {}),
        };
        handlers.onKline(String(data.s || k.s || ''), interval, candle, Boolean(k.x), eventTime);
      }
    };
    socket.onerror = () => fail(socket, '连接错误');
    socket.onclose = () => fail(socket, '推送断开');
  };

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer) return;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = 0;
      connect();
    }, retry);
    retry = Math.min(15_000, retry * 2);
  };

  const sendSubscribe = () => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const next = streamNames(symbols).filter(s => s.endsWith('@depth5') === book);
    const add = next.filter((name) => !subscribed.includes(name));
    const drop = subscribed.filter((name) => !next.includes(name));
    if (drop.length) ws.send(JSON.stringify({ method: 'UNSUBSCRIBE', params: drop, id: 2 }));
    if (add.length) ws.send(JSON.stringify({ method: 'SUBSCRIBE', params: add, id: 1 }));
    subscribed = next;
  };

  connect();

  return {
    stop: () => {
      stopped = true;
      window.clearInterval(watchdog);
      window.clearTimeout(reconnectTimer);
      ws?.close();
      ws = null;
    },
    setSymbols: (next) => {
      symbols = [...new Set(next.filter(Boolean))];
      sendSubscribe();
    },
  };
}
