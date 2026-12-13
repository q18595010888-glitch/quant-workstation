import type { Row } from './core';
import type { PaperAccount } from '../engine/types';

export type Snapshot = { accounts: PaperAccount[]; rows: number; bytes: number; first: number; last: number };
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
    async save(rows: Row[], accounts: PaperAccount[]) {
      const at = Date.now();
      const zip = rows.length
        ? await new Response(
            new Blob([JSON.stringify(rows)]).stream().pipeThrough(new CompressionStream('gzip')),
          ).blob()
        : null;
      const next = {
        accounts,
        rows: snapshot.rows + rows.length,
        bytes: snapshot.bytes + (zip?.size ?? 0),
        first: snapshot.first || (rows.length ? at : 0),
        last: rows.length ? at : snapshot.last,
      };
      const tx = db.transaction(['state', 'blocks'], 'readwrite');
      if (zip) tx.objectStore('blocks').add({ at, zip });
      tx.objectStore('state').put(next, 'latest');
      await new Promise<void>((ok, fail) => {
        tx.oncomplete = () => ok();
        tx.onabort = () => fail(tx.error);
      });
      Object.assign(snapshot, next);
    },
    async scan(start: number, end: number, visit: (row: Row) => void, cancel: () => boolean) {
      const index = () => db.transaction('blocks').objectStore('blocks').index('at');
      const keys = await request(index().getAllKeys(IDBKeyRange.bound(start, end, false, true)));
      for (const key of keys) {
        if (cancel()) throw Error('回放中止');
        const { zip } = await request(db.transaction('blocks').objectStore('blocks').get(key));
        const text = await new Response(zip.stream().pipeThrough(new DecompressionStream('gzip'))).text();
        for (const row of JSON.parse(text)) visit(row);
      }
    },
    async replay(start: number, symbol: string) {
      const range = IDBKeyRange.bound(start, start + 60000, false, true);
      const blocks = await request(db.transaction('blocks').objectStore('blocks').index('at').getAll(range, 100));
      const rows: Row[] = [];
      for (const { zip } of blocks) {
        const text = await new Response(zip.stream().pipeThrough(new DecompressionStream('gzip'))).text();
        const batch: Row[] = JSON.parse(text);
        for (const r of batch) if (r.symbol === symbol) rows.push(r);
      }
      return rows;
    },
  };
}
