import { describe, expect, it, vi } from 'vitest';
import { bestLevels, ExchangeClock, feedProblem, timeSample } from '../src/engine/feedHealth';
import { startPublicStream } from '../src/engine/stream';

describe('public quote freshness', () => {
  it('corrects a fast local clock with the lowest RTT and expires calibration', () => {
    const clock = new ExchangeClock();
    clock.record(timeSample(10000, 10400, 7000)!);
    clock.record(timeSample(11000, 11100, 7750)!);
    clock.record(timeSample(12000, 13000, 9600)!);
    expect(clock.now(14000)).toBe(10700);
    expect(clock.now(205000)).toBe(205000);
    expect(timeSample(10, 3010, 50)).toBeNull();
    expect(timeSample(10, 20, NaN)).toBeNull();
  });
  it('separates missing events from a growing backlog', () => {
    expect(feedProblem(11001, 1000, 1000)).toBe('推送中断');
    expect(feedProblem(11001, 11000, 1000)).toBe('行情积压');
    expect(feedProblem(11001, 11000, 11000)).toBe('');
  });
  it('reads only the best pair from valid depth levels', () => {
    expect(bestLevels({b:[['99','2'],['98','4']],a:[['101','3']]})).toEqual({ b:99,B:2,a:101,A:3 });
    expect(bestLevels({b:[[102,1]],a:[[100,1]]})).toBeNull();
    expect(bestLevels({b:[],a:[[100,1]]})).toBeNull();
  });
  it('drops silent sockets and resubscribes without accepting old callbacks', () => {
    vi.useFakeTimers();
    const clients: Socket[] = [];
    class Socket {
      static OPEN = 1;
      readyState = 1;
      send = vi.fn();
      close = vi.fn();
      onopen?: () => void;
      onmessage?: (ev:{data:string}) => void;
      constructor() { clients.push(this); }
    }
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('WebSocket', Socket);
    const onBook = vi.fn(), onStatus = vi.fn();
    try {
      const stream = startPublicStream({ onBook, onStatus, onKline: vi.fn(), now: Date.now });
      stream.setSymbols(['BTCUSDT']);
      clients.forEach(s => s.onopen?.());
      const old = clients[0].onmessage!;
      vi.advanceTimersByTime(12000);
      expect(onStatus).toHaveBeenCalled();
      expect(clients[0].close).toHaveBeenCalledOnce();
      clients[2].onopen?.();
      expect(clients[2].send.mock.calls[0][0]).toContain('btcusdt@depth5');
      const ev = { data: JSON.stringify({ e:'depthUpdate', s:'BTCUSDT', E:Date.now(), b:[[99,1]], a:[[100,2]] }) };
      old(ev);
      clients[2].onmessage?.(ev);
      expect(onBook).toHaveBeenCalledOnce();
      stream.stop();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
