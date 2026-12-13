import { describe, expect, it } from 'vitest';
import { allowedStreamUrl, streamNames } from '../src/engine/stream';
import { freshAccount, liveScaleAction } from '../src/engine/paper';
import type { Position } from '../src/engine/types';

function pos(over: Partial<Position> = {}): Position {
  return {
    id: 'p',
    symbol: 'BTCUSDT',
    side: 'long',
    qty: 1,
    entry: 100,
    stop: 95,
    target: 110,
    leverage: 2,
    margin: 50,
    plannedLoss: 5,
    strategyId: 'laoemo_trend',
    openedAt: 1,
    signalAt: 1,
    entryFee: 0.1,
    funding: 0,
    slippage: 0,
    reasons: [],
    example: false,
    riskDistance: 5,
    baseQty: 1,
    added: false,
    reduced: false,
    ...over,
  };
}

describe('public stream', () => {
  it('only allows Binance USD-M public sockets', () => {
    expect(allowedStreamUrl('wss://fstream.binance.com/public/stream')).toBe(true);
    expect(allowedStreamUrl('wss://fstream.binance.com/market/stream')).toBe(true);
    expect(allowedStreamUrl('wss://dstream.binance.com/public/ws')).toBe(false);
    expect(allowedStreamUrl('wss://fstream.binance.com/ws-fapi/v1')).toBe(false);
    expect(allowedStreamUrl('wss://evil.example/ws')).toBe(false);
    expect(allowedStreamUrl('https://fapi.binance.com/fapi/v1/order')).toBe(false);
  });

  it('subscribes to book ticker and klines, not orders', () => {
    const names = streamNames(['BTCUSDT']);
    expect(names).toContain('btcusdt@bookTicker');
    expect(names).toContain('btcusdt@kline_15m');
    expect(names).toContain('btcusdt@kline_1m');
    expect(streamNames(['NVDAUSDT']).join(' ')).not.toContain('kline_1m');
    expect(names.join(' ')).not.toMatch(/order/i);
  });
});

describe('live scale', () => {
  it('adds once after half an R and reduces at one R, never on a loss', () => {
    const open = pos();
    expect(liveScaleAction(open, 99)).toBeNull();
    expect(liveScaleAction(open, 102.5)).toBe('add');
    expect(liveScaleAction(pos({ added: true }), 102.5)).toBeNull();
    expect(liveScaleAction(pos({ added: true }), 105)).toBe('reduce');
    expect(liveScaleAction(pos({ added: true, reduced: true }), 106)).toBeNull();
  });

  it('does not put the scale flags into a fresh account', () => {
    expect(freshAccount().positions).toEqual([]);
  });
});
