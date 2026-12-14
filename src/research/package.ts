import type { openArchive } from './archive';
import { code, horizons } from '../suite/rules';
import { settings, exportDeal, localTime, type Deal } from '../suite/account';
import { reserved } from './analysis';
import type { Row } from './core';
const columns = [
  '',
  '采样时间,策略,批次,余额,权益,已用保证金,持仓数',
  '信号时间,策略,批次,合约,方向,状态,时段,中间价,估算成本bp,有利bp,不利bp,断档,' +
    horizons.map((h) => h + 's_bp').join(','),
  Object.keys(exportDeal({ t: 1, opened: 1, closed: 1 } as Deal, 0, '')).join(','),
  '时间,策略,批次,合约,方向,信号时间,余量,价格,原因',
  '窗口开始,策略,合约,强度,延迟ms,成本倍数,退出数,净bp,前段bp,后段bp,未退出,吃单bp,滑点bp',
  '采样时间,合约,状态,时段,断档,帧数',
  '采样时间,来源,状态,累计条数,重连数,接收距今ms',
  '时间,策略,批次,事件,累计丢弃',
  '记录时间,策略,批次,合约,方向,开仓时间,结算时间,费率,标记价,数量,金额U',
];
function line(values: unknown[]) {
  return (
    values
      .map(
        (x) =>
          '"' +
          (typeof x === 'string' && /^\s*[=+\-@]/.test(x) ? "'" : '') +
          String(x ?? '').replaceAll('"', '""') +
          '"',
      )
      .join(',') + '\r\n'
  );
}
export function publicRow(r: Row) {
  const { symbol, event, received } = r;
  if (!/^[A-Z0-9_]{2,48}$/.test(symbol)) return null;
  if (!('bid' in r)) return { symbol, event, received, id: r.id, price: r.price, amount: r.amount, buy: r.buy };
  const { venue, bid, ask, bidQty, askQty, levels, book, calibrated, rules: s } = r;
  return {
    symbol,
    event,
    received,
    venue,
    bid,
    ask,
    bidQty,
    askQty,
    levels,
    book,
    calibrated,
    rules: s
      ? {
          symbol,
          stepSize: s.stepSize,
          minQty: s.minQty,
          minNotional: s.minNotional,
          maxLeverage: s.maxLeverage,
          tickSize: s.tickSize,
        }
      : undefined,
  };
}
export async function exportPackage(
  db: Awaited<ReturnType<typeof openArchive>>,
  cmd: { id: string; from: number; to: number; inc: boolean; raw: boolean },
  sink: (d: any) => Promise<void>,
  status: string,
) {
  const snap = db.snapshot,
    s = snap.suite,
    commit = snap.committed ?? snap.last;
  if (!s || !commit) throw Error('等待首次入库后再导出');
  const start = cmd.from,
    end = cmd.inc ? commit + 1 : Math.min(cmd.to, commit + 1);
  if (end <= start) throw Error('没有新的已入库数据');
  const inside = (t: number) => t >= start && t < end && !reserved(t);
  let entries: Record<number, string> = {},
    size = 0,
    rows = 0,
    first = 0,
    last = 0,
    omitted = 0,
    samples = 0,
    raw = '',
    n = 0;
  const totals = columns.map(() => 0);
  const add = (k: number, a: unknown[]) => {
    const l = line(a);
    entries[k] = (entries[k] ?? '') + l;
    size += l.length;
    totals[k]++;
  };
  const send = async () => {
    if (raw) entries[10] = raw;
    await sink({ id: cmd.id, entries, count: n });
    entries = {};
    size = n = 0;
    raw = '';
  };
  const config = (c: any) => Object.fromEntries(Object.keys(settings()).map((k) => [k, Number(c[k])]));
  const configs = s.accounts.map((a, i) => ({
    strategy: code(i),
    revision: a.revision,
    config: config(a.config),
  }));
  for (let i = 1; i < columns.length; i++) entries[i] = '\ufeff' + columns[i] + '\r\n';
  const deal = (p: Deal, rev: number) => {
    if (inside(p.closed) && !reserved(p.opened)) add(3, Object.values(exportDeal(p, rev, status)));
  };
  const signal = (x: any) => {
    if (cmd.inc ? !reserved(x.t) && x.values.length === horizons.length : inside(x.t))
      add(2, [
        localTime(x.t),
        code(x.i),
        x.rev,
        x.symbol,
        x.s,
        x.state,
        x.period,
        x.m,
        x.cost,
        x.best,
        x.worst,
        x.gap,
        ...horizons.map((_, k) => (x.values[k] === null ? '缺失' : x.values[k])),
      ]);
  };
  for (const a of s.accounts)
    for (const p of a.deals) {
      deal(p, a.revision);
      if (size > 500000) await send();
    }
  for (const x of s.tracks) if (x.values.length < horizons.length) signal(x);
  await db.records(cmd.inc ? start : 0, commit + 1, async (logs, at) => {
    for (const x of logs) {
      if (x.kind === 'signal') signal(x);
      if (x.kind === 'reset' || x.kind === 'olderDeals') {
        const a = x.account ?? x;
        if (x.account && inside(x.at))
          configs.push({ strategy: code(x.index), revision: a.revision, config: config(a.config) });
        for (const p of a.deals) {
          deal(p, a.revision);
          if (size > 500000) await send();
        }
      }
      const time = x.at ?? at;
      if (reserved(time) || (!cmd.inc && !inside(time))) continue;
      const t = localTime(time),
        id = code(x.i ?? 0);
      if (x.kind === 'experiment')
        for (const r of x.results)
          add(5, [
            localTime(x.start),
            r.id,
            r.symbol,
            r.strength,
            r.latency,
            r.cost,
            r.n,
            r.bp,
            r.first,
            r.second,
            r.open,
            x.fee,
            x.slip,
          ]);
      if (x.kind === 'unfilled')
        add(4, [t, id, x.rev, x.symbol, x.side, localTime(x.t), x.qty, x.price, x.reason]);
      if (x.kind === 'risk' || x.kind === 'unfilled') add(8, [t, id, x.rev, x.reason, '']);
      if (x.kind === 'payment' && !reserved(x.t))
        add(9, [
          t,
          id,
          x.rev,
          x.symbol,
          x.side,
          localTime(x.opened),
          localTime(x.t),
          x.rate,
          x.mark,
          x.qty,
          x.amount,
        ]);
      if (x.kind === 'health') {
        samples++;
        x.accounts.forEach((r: number[], i: number) => add(1, [t, code(i), ...r]));
        for (const r of x.market) add(6, [t, r.symbol, r.state, r.period, r.gaps, r.frames]);
        for (const r of x.links) add(7, [t, r.id, r.status, r.count, r.retry, r.age]);
        add(8, [t, '全局', '', x.gate || '就绪', x.dropped]);
      }
      if (size > 500000) await send();
    }
  });
  entries[0] = JSON.stringify(configs, null, 2);
  await send();
  if (cmd.raw)
    await db.blocks(
      Math.max(0, start - (cmd.inc ? 0 : 75000)),
      Math.min(commit + 1, end + (cmd.inc ? 0 : 75000)),
      async (batch) => {
        for (const r of batch) {
          if (reserved(r.received) || reserved(r.event)) {
            omitted++;
            continue;
          }
          if (!cmd.inc && !inside(r.received)) continue;
          const safe = publicRow(r);
          if (!safe) {
            omitted++;
            continue;
          }
          raw += JSON.stringify(safe) + '\n';
          n++;
          rows++;
          first = first ? Math.min(first, r.received) : r.received;
          last = Math.max(last, r.received);
          if (raw.length >= 512000) await send();
        }
      },
    );
  if (n) await send();
  await sink({
    id: cmd.id,
    meta: {
      version: '2.4.0',
      start,
      end,
      incremental: cmd.inc,
      raw: cmd.raw,
      first,
      last,
      rows,
      omitted,
      samples,
      counts: totals.slice(1),
      funding: status,
      notes: [
        '北京时间，左闭右开。增量行情按入库时刻，普通行情按接收时间。',
        '策略中心独立账户。配置为当前及窗口内重置的批次。普通信号按触发时间，增量信号按完成跟踪入库时间，成交按退出时间，资金费按记账时间。',
        '历史版本缺少逐笔撤单、资金费明细与分钟监控。缺项不代表为零。',
        '2027 年 1 月保留。核验文件一致性，无法证明行情无丢失。',
      ],
    },
  });
}
