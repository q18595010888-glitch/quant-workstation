import { Replay } from './analysis';
import type { Row } from './core';

type Result = { results: ReturnType<Replay['results']>; rows: number; excluded: number };
type Read = (visit: (r: Row) => void) => Promise<void>;
export function lane(symbol: string, count: number) {
  let hash = 0;
  for (const c of symbol) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return hash % count;
}
export async function processHistory(read: Read, fee: number, slip: number, stop: () => boolean) {
  const n = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
  const workers: Worker[] = [];
  const batches: Row[][] = [];
  let timeout = 0;
  try {
    const tasks = Array.from(
      { length: n },
      () =>
        new Promise<Result>((resolve, reject) => {
          const w = new Worker(new URL('./replay.worker.ts', import.meta.url), { type: 'module' });
          workers.push(w);
          batches.push([]);
          w.onerror = () => reject(Error('并行处理失败'));
          w.onmessage = (e) => resolve(e.data);
          w.postMessage({ fee, slip });
        }),
    );
    const dispatch = async () => {
      await read((r) => {
        if ('bid' in r && r.venue !== 0) return;
        const i = lane(r.symbol, n);
        if (!batches[i]) throw Error('无法启动回放线程');
        batches[i].push(r);
        if (batches[i].length >= 512) {
          workers[i].postMessage({ rows: batches[i] });
          batches[i] = [];
        }
      });
      workers.forEach((w, i) => {
        w.postMessage({ rows: batches[i] });
        w.postMessage({ finish: true });
      });
    };
    const [parts] = await Promise.all([
      Promise.all(tasks),
      dispatch(),
      new Promise<void>((ok, fail) => {
        timeout = window.setTimeout(() => fail(Error('回放超时')), 45000);
        Promise.all(tasks).then(() => ok(), fail);
      }),
    ]);
    const results = parts.flatMap((p) => p.results).sort((a, b) => (b.net ?? -Infinity) - (a.net ?? -Infinity));
    return {
      fee,
      slip,
      workers: n,
      rows: parts.reduce((s, p) => s + p.rows, 0),
      excluded: parts.reduce((s, p) => s + p.excluded, 0),
      results,
    };
  } catch (e) {
    if (stop()) throw e;
    workers.forEach((w) => w.terminate());
    const run = new Replay(fee, slip);
    await read((r) => run.add(r));
    return { fee, slip, workers: 0, rows: run.rows, excluded: run.excluded, results: run.results() };
  } finally {
    window.clearTimeout(timeout);
    workers.forEach((w) => w.terminate());
  }
}
