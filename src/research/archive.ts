import type { State } from '../suite/suite';
import type { Row } from './core';
import type { PaperAccount } from '../engine/types';

export type Snapshot = {
  committed?: number;
  suite?: State;
  accounts: PaperAccount[];
  rows: number;
  bytes: number;
  first: number;
  last: number;
};
export const empty = (): Snapshot => ({ accounts: [], rows: 0, bytes: 0, first: 0, last: 0 });
function request<T>(req: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function openArchive() {
  const req = indexedDB.open('public-market-v1', 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore('blocks', { autoIncrement: true }).createIndex('at', 'at');
    req.result.createObjectStore('state');
  };
  const db = await request(req);
  const snapshot: Snapshot =
    (await request(db.transaction('state').objectStore('state').get('latest'))) ?? empty();
  return {
    snapshot,
    async archive(after: string) {
      const store = db.transaction('state').objectStore('state');
      const range = IDBKeyRange.bound(after || 'log:', 'log;', true, true);
      const [keys, values] = await Promise.all([
        request(store.getAllKeys(range, 100)),
        request(store.getAll(range, 100)),
      ]);
      return { last: keys.at(-1), records: values.flat() };
    },
    async save(rows: Row[], accounts: PaperAccount[], suite: State, logs: unknown[]) {
      const copy = structuredClone({ suite, accounts });
      const at = Math.max(Date.now(), (snapshot.committed ?? snapshot.last) + 1);
      const zip = rows.length
        ? await new Response(
            new Blob([JSON.stringify(rows)]).stream().pipeThrough(new CompressionStream('gzip')),
          ).blob()
        : null;
      const next = {
        ...copy,
        committed: at,
        rows: snapshot.rows + rows.length,
        bytes: snapshot.bytes + (zip?.size ?? 0),
        first: snapshot.first || (rows.length ? at : 0),
        last: rows.length ? at : snapshot.last,
      };
      const tx = db.transaction(['state', 'blocks'], 'readwrite');
      if (zip) tx.objectStore('blocks').add({ at, zip });
      if (logs.length) tx.objectStore('state').add(logs, 'log:' + at + ':' + crypto.randomUUID());
      tx.objectStore('state').put(next, 'latest');
      const hour = Math.floor(at / 3600000);
      if (!snapshot.last || Math.floor(snapshot.last / 3600000) !== hour)
        tx.objectStore('state').put(next, 'backup:' + (hour % 24));
      await new Promise<void>((ok, fail) => {
        tx.oncomplete = () => ok();
        tx.onabort = () => fail(tx.error);
      });
      Object.assign(snapshot, next);
    },
    async records(start: number, end: number, visit: (logs: any[], at: number) => Promise<void>) {
      let low = 'log:' + String(start).padStart(13, '0') + ':';
      const high = 'log:' + String(end).padStart(13, '0') + ':';
      while (low < high) {
        const store = db.transaction('state').objectStore('state');
        const range = IDBKeyRange.bound(low, high, true, true);
        const [keys, values] = await Promise.all([
          request(store.getAllKeys(range, 20)),
          request(store.getAll(range, 20)),
        ]);
        if (!keys.length) return;
        for (let j = 0; j < keys.length; j++) {
          low = String(keys[j]);
          await visit(values[j], Number(low.split(':')[1]));
        }
      }
    },
    async blocks(start: number, end: number, visit: (rows: Row[]) => Promise<void>) {
      const idx = db.transaction('blocks').objectStore('blocks').index('at');
      const keys = await request(idx.getAllKeys(IDBKeyRange.bound(start, end, false, true)));
      for (const k of keys) {
        const { zip } = await request(db.transaction('blocks').objectStore('blocks').get(k));
        await visit(
          JSON.parse(await new Response(zip.stream().pipeThrough(new DecompressionStream('gzip'))).text()),
        );
      }
    },
    async scan(start: number, end: number, visit: (row: Row) => void, cancel: () => boolean) {
      const index = () => db.transaction('blocks').objectStore('blocks').index('at');
      const keys = await request(index().getAllKeys(IDBKeyRange.bound(start - 75000, end + 75000, false, true)));
      for (const key of keys) {
        if (cancel()) throw Error('回放中止');
        const { zip } = await request(db.transaction('blocks').objectStore('blocks').get(key));
        const text = await new Response(zip.stream().pipeThrough(new DecompressionStream('gzip'))).text();
        for (const row of JSON.parse(text)) if (row.received >= start && row.received < end) visit(row);
      }
    },
    async replay(start: number, symbol: string) {
      const rows: Row[] = [];
      await this.scan(
        start,
        start + 60000,
        (r) => {
          if (r.symbol === symbol) rows.push(r);
        },
        () => false,
      );
      return rows;
    },
  };
}
