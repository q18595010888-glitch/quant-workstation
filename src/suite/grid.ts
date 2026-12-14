import type { Row } from '../research/core';
import { reserved } from '../research/analysis';
import { experiment, stats } from './suite';
import { code } from './rules';
import type { SymbolSpec } from '../engine/types';
export const variants = [
  [1, 0, 1],
  [1, 500, 1],
  [1.25, 0, 1],
  [1, 0, 2],
];
export class Grid {
  runs: ReturnType<typeof experiment>[];
  count = 0;
  skipped = 0;
  constructor(
    public fee: number,
    public slip: number,
  ) {
    this.runs = variants.map(([strength, delay, cost]) => experiment(delay, strength, fee * cost, slip * cost));
  }
  push(r: Row) {
    if (reserved(r.received) || reserved(r.event)) return;
    if ('bid' in r && r.venue !== 0) return;
    let spec: SymbolSpec | undefined;
    if ('bid' in r) {
      if (!r.rules || !r.calibrated || !r.book) {
        this.skipped++;
        return;
      }
      spec = r.rules;
      this.count++;
    } else spec = this.runs[0].marks.get(r.symbol)?.rules;
    for (const run of this.runs) run.accept(r, spec, !!spec);
  }
  finish(start: number) {
    const results = this.runs.flatMap((run, i) =>
      run.state.accounts.slice(0, 9).flatMap((a, j) => {
        const [strength, latency, cost] = variants[i];
        const per = new Set([...a.deals, ...a.positions].map((x) => x.symbol));
        if (!per.size) per.add('—');
        return [...per].map((symbol) => {
          const deals = a.deals.filter((x) => x.symbol === symbol),
            s = stats(deals);
          return {
            id: code(j),
            symbol,
            strength,
            latency,
            cost,
            n: s.n,
            bp: s.bp,
            first: stats(deals.filter((x) => x.closed < start + 300000)).bp,
            second: stats(deals.filter((x) => x.opened >= start + 300000)).bp,
            open: a.positions.filter((x) => x.symbol === symbol).length,
          };
        });
      }),
    );
    return { results, start, count: this.count, skipped: this.skipped };
  }
}
export type Result = ReturnType<Grid['finish']>;
