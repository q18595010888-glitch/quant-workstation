import { expect, it } from 'vitest';
import { consensus, targets, entryGate, timestamp } from '../src/research/sources';
import { allowedMarketUrl } from '../src/engine/allowlist';
import { lane } from '../src/research/parallel';
import { createRequire } from 'node:module';
const main = createRequire(import.meta.url)('../electron/allowlist.cjs');
const point = (i: number, offset: number) => ({
  name: targets[i][0],
  state: '可达',
  sample: { offset, at: 1000, rtt: 20 },
});
it('requires independent votes and accepts identical timestamps', () => {
  expect(consensus([point(0, 0), point(1, 0)], 1000)).toBeUndefined();
  expect(consensus([point(2, 0), point(4, 0)], 1000)?.sample.offset).toBe(0);
  expect(consensus([point(0, 0), point(1, 0), point(2, 400)], 1000)).toBeUndefined();
});
it('rejects expired, split, ambiguous and non-majority clocks', () => {
  expect(consensus([point(0, 2), point(3, 1)], 76001)).toBeUndefined();
  expect(consensus([point(0, 0), point(2, 230), point(3, 450)], 1000)).toBeUndefined();
  expect(consensus([point(0, 0), point(2, 5), point(3, 600), point(4, 900)], 1000)).toBeUndefined();
  expect(consensus([point(0, 0), point(2, 6), point(4, 600)], 1000)?.sample.offset).toBe(3);
});
it('permits reference timing without granting simulated entry', () => {
  const ref = consensus([point(2, 13), point(4, 9)], 1000)!;
  expect(ref.sample.offset).toBe(11);
  expect(entryGate(ref.reference, 900, 1000, false, true)).toContain('观察');
  const full = consensus([point(0, 10), point(4, 9)], 1000)!;
  expect(entryGate(full.reference, 900, 1000, false, true)).toBe('');
  expect(entryGate(full.reference, 900, 1000, false, false)).toBeTruthy();
  expect(entryGate(full.reference, 900, 120900, false, true)).toBeTruthy();
  expect(entryGate(full.reference, 900, 1000, true, true)).toBeTruthy();
});
it('accepts only fixed read-only external clocks in both layers', () => {
  for (const allow of [main.allowedMarketUrl, allowedMarketUrl]) {
    for (const [, url] of targets) expect(allow(url)).toBe(true);
    for (const [, url] of targets.slice(1)) {
      expect(allow(url + '?key=123')).toBe(false);
      expect(allow(url.replace('time', 'order'))).toBe(false);
    }
  }
});
it('parses clock fields only on valid payloads', () => {
  expect(timestamp(2, { code: '0', data: [{ ts: '1234' }] })).toBe(1234);
  expect(timestamp(3, { retCode: 0, time: 1234 })).toBe(1234);
  expect(timestamp(4, { epoch: 1.234 })).toBe(1234);
  expect(timestamp(2, { code: '1', data: [{ ts: '1234' }] })).toBeNaN();
});
it('keeps BTC and ETH in stable partitions', () => {
  const symbols = ['BTCUSDT', 'ETHUSDT', 'SKHYNIXUSDT', 'SAMSUNGUSDT'];
  const bins = symbols.map((x) => lane(x, 4));
  expect(new Set(bins).size).toBeGreaterThan(1);
  expect(bins).toEqual(symbols.map((x) => lane(x, 4)));
});
