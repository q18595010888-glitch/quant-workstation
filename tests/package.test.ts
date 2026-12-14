import { it, expect } from 'vitest';
import { initial } from '../src/suite/suite';
import { exportPackage } from '../src/research/package';
const t = Date.UTC(2026, 11, 14, 4);
async function collect(inc: boolean, raw = true) {
  const suite = initial();
  Object.assign(suite.accounts[0].config, { proxy: 'SECRET' });
  const row = {
    symbol: 'BTCUSDT',
    received: t,
    event: t,
    secret: 'SECRET',
    venue: 0,
    bid: 99,
    ask: 101,
    bidQty: 1,
    askQty: 2,
    rules: { key: 'SECRET', stepSize: 0.001 },
  };
  const january = Date.UTC(2027, 0, 12);
  const db = {
    snapshot: { committed: t + 300, suite },
    records: async (_a: number, _b: number, fn: Function) =>
      fn([{ kind: 'risk', at: t, reason: '手动暂停', i: 0, rev: 1 }], t + 1),
    blocks: async (_a: number, _b: number, fn: Function) =>
      fn([row, { ...row, received: january, event: january }]),
  };
  const data: any[] = [];
  await exportPackage(
    db as any,
    { id: 'test', from: t - 1, to: t + 1000, raw, inc },
    async (x) => {
      data.push(x);
    },
    '未核对',
  );
  return data;
}
it('keeps only public fields and removes reserved rows', async () => {
  const rows = await collect(false);
  expect(JSON.stringify(rows)).not.toContain('SECRET');
  expect(rows.at(-1).meta).toMatchObject({ rows: 1, omitted: 1 });
  expect(rows[0].entries[8]).toContain('手动暂停');
});
it('supports tables only and advances increment to committed cutoff', async () => {
  expect((await collect(false, false)).at(-1).meta.rows).toBe(0);
  expect((await collect(true)).at(-1).meta.end).toBe(t + 301);
});
