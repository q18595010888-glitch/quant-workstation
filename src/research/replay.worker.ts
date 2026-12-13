import { Replay } from './analysis';
import type { Row } from './core';
let replay: Replay;
self.onmessage = ({ data }: { data: { fee: number; slip: number; rows?: Row[]; finish?: boolean } }) => {
  if (data.finish) self.postMessage({ results: replay.results(), rows: replay.rows, excluded: replay.excluded });
  else if (data.rows) for (const row of data.rows) replay.add(row);
  else replay = new Replay(data.fee, data.slip);
};
