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
    names.push(`${s}@bookTicker`);
    for (const tf of SLOW_INTERVALS) names.push(`${s}@kline_${tf}`);
    if (M1_STREAM.has(symbol)) names.push(`${s}@kline_1m`);
  }
  return names;
}

export interface StreamHandlers {
  onBook: (symbol: string, bid: number, ask: number, eventTime: number, bidQty: number, askQty: number) => void;
  onKline: (symbol: string, interval: Timeframe, candle: Candle, closed: boolean, eventTime: number) => void;
  onStatus: (mode: 'push' | 'down') => void;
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
    socket.onopen = () => {
      retry = 1000;
      subscribed = [];
      sendSubscribe();
    };
    socket.onmessage = (ev) => {
      const received = Date.now();
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      const data = (msg.data as Record<string, unknown> | undefined) || msg;
      const event = String(data.e || '');
      const eventTime = Number(data.E ?? (book ? NaN : received));
      if (book && event === 'bookTicker') {
        const bid = Number(data.b);
        const ask = Number(data.a);
        const symbol = String(data.s || '');
        if (symbol && bid > 0 && ask > 0) handlers.onBook(symbol, bid, ask, eventTime, Number(data.B) || 0, Number(data.A) || 0);
      } else if (!book && event === 'kline') {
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
    socket.onerror = () => {};
    socket.onclose = () => {
      if (ws === socket) ws = null;
      if (!stopped) {
        if (book) handlers.onStatus('down');
        scheduleReconnect();
      }
    };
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
    const next = streamNames(symbols).filter(s => s.endsWith('@bookTicker') === book);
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
