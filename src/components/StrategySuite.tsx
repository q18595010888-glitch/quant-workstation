import Transfer, { type Status } from './Transfer';
import { useEffect, useState } from 'react';
import { desktop } from '../engine/market';
import { setView } from '../state/store';
import { rules, code, horizons, day } from '../suite/rules';
import { review, stats, type Summary } from '../suite/suite';
import { exportDeal, localTime, type Deal } from '../suite/account';
import type { Result } from '../suite/grid';
import './suite.css';
type Panel = Summary & { grid?: Result; gridBusy: boolean; gridAuto: boolean };
type Info = {
  transfer: Status;
  active: boolean;
  problem: string;
  dir: string;
  machine: { cpu: number; crashes: number; free: number; total: number; seconds: number; cores: number };
  data?: {
    suite: Panel;
    free: number;
    bytes: number;
    now: number;
    rows: number;
    dropped: number;
    started: number;
    last: number;
    fault: string;
    health: { gate: string; reference: string };
  };
};
const tabs = ['独立账户', '信号追踪', '绩效排行', '成交账本', '历史重放', '复盘与审核', '运行与存储'];
const fmt = (x?: number | null, n = 2) =>
  x == null || !Number.isFinite(x) ? '—' : x.toLocaleString('en-US', { maximumFractionDigits: n });
const at = (t: number) => new Date(t + 28800000).toISOString().slice(5, 19).replace('T', ' ');
const head = (s: string) => (
  <thead>
    <tr>
      {s.split('|').map((x) => (
        <th key={x}>{x}</th>
      ))}
    </tr>
  </thead>
);
const tone = (x: number) => <span className={x > 0 ? 'up' : x < 0 ? 'down' : ''}>{fmt(x, 4)}</span>;
const label = (i: number) => code(i) + ' · ' + rules[i][0];
function download(name: string, txt: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + txt], { type: 'text/plain;charset=utf-8' }));
  a.download = 'Quant-' + Date.now() + '-' + name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
function csv(name: string, rows: object[]) {
  if (!rows.length) return;
  const fields = Object.keys(rows[0]);
  const lines = rows.map((r) =>
    fields
      .map((k) => {
        const v = (r as Record<string, unknown>)[k];
        const x = Array.isArray(v) ? JSON.stringify(v) : String(v ?? '');
        return '"' + (typeof v === 'string' && /^[=+@-]/.test(x) ? "'" : '') + x.replaceAll('"', '""') + '"';
      })
      .join(','),
  );
  download(name + '.csv', [fields.join(','), ...lines].join('\r\n'));
}
function Curve({ rows }: { rows: number[] }) {
  const hi = Math.max(...rows),
    lo = Math.min(...rows);
  return (
    <svg viewBox="0 0 250 58" preserveAspectRatio="none" className="equityline" aria-label="已实现净额曲线">
      <path d="M0 55H250 M0 29H250 M0 3H250" stroke="var(--line2)" />
      <polyline
        points={rows
          .map((x, j) => (250 * j) / Math.max(1, rows.length - 1) + ',' + (54 - (50 * (x - lo)) / (hi - lo || 1)))
          .join(' ')}
        stroke="var(--acc)"
        strokeWidth="2"
        fill="none"
      />
    </svg>
  );
}
const lab = desktop()?.lab;
function correlations(groups: Deal[][]) {
  const series = groups.map((ds) => {
    const m = new Map<number, number>();
    for (const d of ds) {
      const hour = Math.floor(d.closed / 3600000);
      m.set(hour, (m.get(hour) ?? 0) + d.net);
    }
    return m;
  });
  return series.flatMap((a, i) =>
    series.flatMap((b, j) => {
      if (j <= i) return [];
      const common = [...a.keys()].filter((k) => b.has(k));
      const n = common.length;
      if (n < 3) return [];
      const center = (m: Map<number, number>) => {
        const xs = common.map((k) => m.get(k)!);
        const avg = xs.reduce((a, b) => a + b, 0) / n;
        return xs.map((x) => x - avg);
      };
      const x = center(a),
        y = center(b),
        norm = Math.hypot(...x) * Math.hypot(...y);
      return norm
        ? [{ pair: code(i) + ' / ' + code(j), n, r: x.reduce((s, v, k) => s + v * y[k], 0) / norm }]
        : [];
    }),
  );
}
export function StrategySuite() {
  const [transfer, showTransfer] = useState(false);
  const [info, setInfo] = useState<Info>(),
    [tab, setTab] = useState(0),
    [i, select] = useState(0),
    
    [msg, say] = useState(''),
    [cap, setCap] = useState(''),
    [until, setUntil] = useState(''),
    [model, setModel] = useState(''),
    [ai, setAi] = useState('');
  const [symbol, pick] = useState(''),
    [stage, phase] = useState(''),
    [session, period] = useState(''),
    [when, date] = useState(''),
    [strategy, choose] = useState(''),
    [version, rev] = useState('');
  const d = info?.data,
    s = d?.suite,
    a = s?.accounts[i],
    
    m = info?.machine;
  async function send(action: string, extra: Record<string, unknown> = {}) {
    if (!lab) return;
    try {
      const x = await lab({ action, ...extra });
      setInfo(x);
      if (action !== 'state') say('');
    } catch (e) {
      say(String(e));
    }
  }
  const op = (op: string, args: Record<string, unknown> = {}) => send('suite', { op, index: i, ...args });
  useEffect(() => {
    void send('state');
    const id = setInterval(() => void send('state'), 1500);
    return () => clearInterval(id);
  }, []);
  async function logs() {
    try {
      const chunks: string[] = [];
      let after = '';
      do {
        const res = await lab!({ action: 'logs', after });
        if (res.error) throw Error(res.error);
        const x = res.replay;
        after = x.last;
        chunks.push(...x.records.map((r: unknown) => JSON.stringify(r)));
      } while (after);
      if (chunks.length) download('archive.jsonl', chunks.join('\n'));
      else say('还没有已完成的归档记录');
    } catch (e) {
      say(String(e));
    }
  }
  const all = s?.accounts.slice(0, 9) ?? [];
  const matches = (x: { symbol: string; state: string; period: string; t: number; i: number }, batch: number) =>
    (!symbol || x.symbol === symbol) &&
    (!stage || stage === x.state) &&
    (!session || session === x.period) &&
    (!when || day(x.t) === when) &&
    (!strategy || code(x.i) === strategy) &&
    (!version || String(batch) === version);
  const groups = all.map((b) => b.deals.filter((p) => matches(p, b.revision)));
  const deals = groups.flat().sort((a, b) => b.closed - a.closed);
  const tracks = s?.tracks.filter((x) => matches(x, x.rev)).reverse() ?? [];
  const rank = groups
    .flatMap((g, id) => {
      const b = all[id];
      if ((strategy && strategy !== code(id)) || (version && version !== String(b.revision))) return [];
      return [...new Set(g.map((x) => x.symbol).concat(g.length ? [] : [symbol || '—']))].map((sym) => {
        const r = stats(g.filter((x) => x.symbol === sym));
        return { rule: code(id), symbol: sym, version: '1.0.0 #' + b.revision, ...r };
      });
    })
    .sort((a, b) => (b.bp ?? -Infinity) - (a.bp ?? -Infinity));
  const pool = [...all.flatMap((x) => x.deals), ...(s?.tracks ?? [])];
  const filter = (value: string, set: (x: string) => void, items: string[], title: string) => (
    <select value={value} onChange={(e) => set(e.target.value)}>
      <option value="">{title}</option>
      {[...new Set(items)].map((x) => (
        <option key={x} value={x}>
          {x}
        </option>
      ))}
    </select>
  );
  const current = stats(a?.deals ?? []);
  return (
    <section className="screen suite">
      <div className="pagehead">
        <div>
          <h2>
            策略归档 <small>V2.4.0　模拟测试</small>
          </h2>
          <p>独立账本 · 北京时间 · 不向交易所发送订单</p>
        </div>
        <span className="spacer" />
        <button className="btn" disabled={!info?.transfer} onClick={() => showTransfer(!transfer)}>
          {transfer ? '返回策略归档' : '研究数据包'}
        </button>
        <button className="btn" onClick={() => setView('research')}>
          行情与连接诊断
        </button>
        {!info?.active && (
          <button data-start-suite className="btn pri" disabled={!lab || !info} onClick={() => send('start')}>
            启动采集
          </button>
        )}
      </div>
      {transfer && info?.transfer ? (
        <Transfer data={info.transfer} active={info.active} />
      ) : !s || !d || !a ? (
        <div className="card empty">
          {msg ||
            info?.problem ||
            (!lab
              ? '请使用桌面版'
              : info?.active
                ? '正在载入本地账户…'
                : '在研究中心选择数据目录，或直接启动采集。旧策略已归档，仅可查看历史和行情。')}
        </div>
      ) : (
        <>
          <div className="summarystrip card">
            <div>
              <small>独立模拟运行中</small>
              <strong>{all.filter((x) => x.run).length} / 9</strong>
            </div>
            <div>
              <small>观察标的</small>
              <strong>{s.market.length}</strong>
            </div>
            <div>
              <small>当前批次信号</small>
              <strong>
                {fmt(
                  all.reduce((n, b) => n + b.signals, 0),
                  0,
                )}
              </strong>
            </div>
            <div>
              <small>最近报价时差</small>
              <strong>{s.lastDelay} ms</strong>
            </div>
            <div className="wide">
              <small>新仓检查 · {d.health.reference || '等待校时'}</small>
              <span style={{ color: d.health.gate ? 'var(--warn)' : 'var(--ok)' }}>
                {d.health.gate || '就绪 · 按独立开关运行'}
              </span>
            </div>
          </div>
          <div className="card panel">
            <div className="tabs">
              {tabs.map((x, j) => (
                <button
                  key={x}
                  data-suite-tab={j}
                  className={j === tab ? 'on' : ''}
                  onClick={() => {
                    setTab(j);
                    say('');
                    
                  }}
                >
                  {x}
                </button>
              ))}
            </div>
            {(msg || s.message || d.fault) && <div className="notice">{d.fault || msg || s.message}</div>}
            {tab >= 1 && tab <= 3 && (
              <div className="tools">
                {filter(
                  strategy,
                  choose,
                  all.map((_, j) => code(j)),
                  '全部策略',
                )}
                {filter(
                  symbol,
                  pick,
                  pool.map((x) => x.symbol),
                  '全部合约',
                )}
                {filter(
                  stage,
                  phase,
                  pool.map((x) => x.state),
                  '全部状态',
                )}
                {filter(
                  session,
                  period,
                  pool.map((x) => x.period),
                  '全部时段',
                )}
                {filter(
                  version,
                  rev,
                  [...all.map((x) => String(x.revision)), ...s.tracks.map((x) => String(x.rev))],
                  '全部批次',
                )}
                <input type="date" value={when} onChange={(e) => date(e.target.value)} />
                <button
                  className="chip"
                  onClick={() => {
                    pick('');
                    phase('');
                    period('');
                    date('');
                    choose('');
                    rev('');
                  }}
                >
                  清除筛选
                </button>
                <button
                  className="btn"
                  disabled={!(tab === 1 ? tracks.length : tab === 2 ? rank.length : deals.length)}
                  onClick={() =>
                    csv(
                      tabs[tab],
                      tab === 1
                        ? tracks.map((x) => ({
                            策略: code(x.i),
                            信号时间北京: localTime(x.t),
                            方向: x.s > 0 ? '多' : '空',
                            ...x,
                            ...Object.fromEntries(horizons.map((sec, k) => [sec + 's_bp', x.values[k]])),
                          }))
                        : tab === 2
                          ? rank.map(({ curve, ...r }) => ({
                              ...r,
                              完成退出笔数: r.n,
                              净额为正比例百分数: r.win,
                              核对状态: s.fundingStatus,
                            }))
                          : deals.map((p) => exportDeal(p, all[p.i].revision, s.fundingStatus)),
                    )
                  }
                >
                  导出 CSV
                </button>
              </div>
            )}
            <div className="suitebody">
              {tab === 0 && (
                <div className="two">
                  <div className="watch">
                    <table>
                      <thead>
                        <tr>
                          <th>策略名称</th>
                          <th>状态</th>
                          <th>信号</th>
                          <th>持仓</th>
                          <th>权益 U</th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.accounts.map((b, j) => (
                          <tr
                            key={j}
                            className={j === i ? 'selected' : ''}
                            onClick={() => {
                              select(j);
                              
                              
                            }}
                          >
                            <td>
                              <button type="button" className="rule" aria-pressed={i === j}>
                                <span>{code(j)}</span>
                                {rules[j][0]}
                              </button>
                            </td>
                            <td>
                              <span
                                className={
                                  'runState ' +
                                  (j === 9
                                    ? 'locked'
                                    : b.run
                                      ? d.health.gate
                                        ? 'blocked'
                                        : 'running'
                                      : 'watching')
                                }
                              >
                                {j === 9 ? '锁定' : b.run ? (d.health.gate ? '受限' : '运行') : '观察'}
                              </span>
                            </td>
                            <td>{b.signals}</td>
                            <td>{b.positions.length}</td>
                            <td>{j === 9 ? '—' : fmt(b.equity)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p>
                      每条策略独立计账，支持同标的多空并存。权益按最新盘口估算，未收到报价时以入场价占位。手动账本的全部平仓不影响这些账户。
                    </p>
                  </div>
                  <div className="editor" key={i}>
                    <h3>
                      <span>{code(i)}</span>
                      {rules[i][0]}
                      <small>批次 {a.revision}</small>
                    </h3>
                    <p>{rules[i][1]}</p>
                    {i !== 9 && (
                      <>
                        <div className="controls">历史方案只读 · 不再开仓 {a.positions.length>0&&<button onClick={()=>op('flatten')}>本账户全平</button>}</div>{current.n > 0 ? (
                          <>
                            <p>
                              平均持有 {fmt(current.held)} 秒 · 波动止损{' '}
                              {a.deals.filter((p) => p.reason === '波动止损').length} 次 · 到期退出{' '}
                              {a.deals.filter((p) => p.reason === '时间退出').length} 次<br />
                              每笔参考价毛收益 {fmt(current.平均毛收益bp)} bp · 手续费与滑点{' '}
                              {fmt((current.平均毛收益bp ?? 0) - (current.平均再扣滑点后bp ?? 0))} bp ·
                              含已知资金费净额 {fmt(current.bp)} bp
                            </p>
                            <Curve rows={current.curve} />
                            <p>
                              最近 {current.n} 笔退出净额曲线　{tone(current.net)} U　最大回撤 {fmt(current.dd)} U
                            </p>
                          </>
                        ) : (
                          <p className="emptyCurve">首笔退出后显示净盈亏曲线与回撤</p>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}
              {tab === 1 && (
                <>
                  <p>
                    最近 500 条信号 ·
                    按信号中间价计算方向基点，未扣成本。空白表示未到期，缺失表示窗口内无报价。最大波动按约一秒采样，断档不补价。60s
                    仅比较方向波动和假设费用、滑点与价差（做市按点差抵消），未计资金费和深度冲击。
                  </p>
                  <table>
                    {head(
                      '信号时间|策略|合约|方向|状态|时段|预估成本|60s 超成本|有利|不利|' +
                        horizons.map((x) => x + 's').join('|'),
                    )}
                    <tbody>
                      {tracks.map((x) => (
                        <tr key={[x.i, x.t, x.symbol, x.s].join('-')}>
                          <td>{at(x.t)}</td>
                          <td>
                            {code(x.i)} #{x.rev}
                          </td>
                          <td>{x.symbol}</td>
                          <td>{x.s > 0 ? '多' : '空'}</td>
                          <td>
                            {x.state}
                            {x.gap ? ' · 断档' : ''}
                          </td>
                          <td>{x.period}</td>
                          <td>{fmt(x.cost)}</td>
                          <td>{x.values[5] == null ? '—' : x.values[5] > x.cost ? '是' : '否'}</td>
                          <td>{fmt(x.best)}</td>
                          <td>{fmt(x.worst)}</td>
                          {horizons.map((h, k) => (
                            <td key={h}>
                              {x.values[k] === null ? '缺失' : x.values[k] === undefined ? '' : fmt(x.values[k])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!tracks.length && <p>等待至少 21 个连续五档采样点和符合规则的信号。</p>}
                </>
              )}
              {tab === 2 && (
                <>
                  <p>
                    各策略最近 500 笔退出 ·
                    按平均净基点排序，部分平仓分笔计算。净额含已入账资金费，滑点已体现在成交价。{s.fundingStatus}
                    。均为开发样本。
                  </p>
                  <table>
                    {head(
                      '策略|合约|批次|笔数|平均净 bp|毛额 U|净额 U|费用 U|滑点 U|资金费 U|回撤 U|正值 %|盈亏比|盈利因子|连亏|持有秒|挂单入场 %',
                    )}
                    <tbody>
                      {rank.map((r) => (
                        <tr key={r.rule + r.symbol}>
                          {[
                            r.rule,
                            r.symbol,
                            r.version,
                            r.n,
                            fmt(r.bp),
                            fmt(r.gross, 4),
                            tone(r.net),
                            fmt(r.fees, 4),
                            fmt(r.slip, 4),
                            fmt(r.fund, 4),
                            fmt(r.dd),
                            fmt(r.win),
                            fmt(r.ratio),
                            fmt(r.pf),
                            r.max,
                            fmt(r.held),
                            fmt(r.maker),
                          ].map((v, j) => (
                            <td key={j}>{v}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <h3>整批运行统计 · 不随上方筛选</h3>
                  <table>
                    {head('策略|发出委托|实际入场|成交率 %|拒绝|撤销|模拟开启后每小时入场')}
                    <tbody>
                      {all.map((b, j) => (
                        <tr key={j}>
                          <td>{label(j)}</td>
                          <td>{b.sent}</td>
                          <td>{b.fills}</td>
                          <td>{b.sent ? fmt((100 * b.fills) / b.sent) : '—'}</td>
                          <td>{b.rejected}</td>
                          <td>{b.cancelled}</td>
                          <td>
                            {b.start && d.now > b.start ? fmt((b.fills * 3600000) / (d.now - b.start)) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
              {tab === 3 && (
                <>
                  <h3>持仓和委托 · 全账户</h3>
                  <table>
                    {head('策略|合约|方向|状态|数量|价格|时间')}
                    <tbody>
                      {all.flatMap((b, id) =>
                        [...b.positions, ...b.orders].map((x) => (
                          <tr key={id + x.symbol + x.s}>
                            <td>{code(id)}</td>
                            <td>{x.symbol}</td>
                            <td>{x.s > 0 ? '多' : '空'}</td>
                            <td>{'opened' in x ? x.reason || '持仓' : x.live ? '排队' : '待响应'}</td>
                            <td>{'opened' in x ? x.qty : x.want}</td>
                            <td>{'opened' in x ? x.entry : x.price}</td>
                            <td>{at(x.t)}</td>
                          </tr>
                        )),
                      )}
                    </tbody>
                  </table>
                  <h3>退出流水 · 各账户最近 500 笔</h3>
                  <table>
                    {head(
                      '策略|合约|方向|信号|入场|退出|数量|入场价|退出价|滑点后毛额|费用|资金费|净额|原因|持有秒|净 bp',
                    )}
                    <tbody>
                      {deals.map((p, k) => (
                        <tr key={k}>
                          {[
                            code(p.i),
                            p.symbol,
                            p.s > 0 ? '多' : '空',
                            at(p.t),
                            at(p.opened),
                            at(p.closed),
                            p.qty,
                            fmt(p.entry, 7),
                            fmt(p.exit, 7),
                            fmt(p.gross, 4),
                            fmt(p.fee, 4),
                            fmt(p.fund, 4),
                            tone(p.net),
                            p.reason,
                            fmt((p.closed - p.opened) / 1000, 3),
                            fmt(p.bp),
                          ].map((v, j) => (
                            <td key={j}>{v}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}

              {tab === 4 && (
                <>
                  <div className="tools">
                    截止时间（本地）
                    <input type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
                    <button
                      className="btn pri"
                      disabled={s.gridBusy}
                      onClick={() => op('grid', { end: until ? new Date(until).getTime() : 0 })}
                    >
                      {s.gridBusy ? '运行中…' : '重放前 10 分钟'}
                    </button>
                    <button className="btn" onClick={() => op('auto', { on: !s.gridAuto })}>
                      {s.gridAuto ? '关闭滚动实验' : '每 5 分钟重算'}
                    </button>
                    <button className="chip" disabled={!s.grid} onClick={() => csv('grid', s.grid!.results)}>
                      导出全部组合
                    </button>
                  </div>
                  <p>
                    独立标准化实验 · 每组初始 10,000 U，单笔保证金 100 U，1 倍，60
                    秒时间退出。使用交易台吃单费和滑点、挂单费 2
                    bp，成本压力倍数仅放大吃单费和滑点，未计资金费。强度只改变使用该参数的触发阈值。
                  </p>
                  <p>
                    按保存顺序重放 v1 五档数据。前后各五分钟只统计完整落在分段内的成交，滚动窗口有重叠。2027 年 1
                    月封存。没有完成的组合仍保留。
                  </p>
                  {s.grid && (
                    <>
                      <p>
                        起点 {at(s.grid.start)}　可用盘口 {s.grid.count}　缺档或未校时 {s.grid.skipped}
                      </p>
                      <table>
                        {head('策略|合约|阈值强度|延迟 ms|成本倍数|完成|未平|平均净 bp|前段 bp|后段 bp')}
                        <tbody>
                          {s.grid.results.map((x, k) => (
                            <tr key={k}>
                              {[
                                x.id,
                                x.symbol,
                                x.strength,
                                x.latency,
                                x.cost,
                                x.n,
                                x.open,
                                fmt(x.bp),
                                fmt(x.first),
                                fmt(x.second),
                              ].map((v, j) => (
                                <td key={j}>{v}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </>
                  )}
                </>
              )}
              {tab === 5 && (
                <>
                  <h3>人工审核与本地统计 · 不改变模拟开关</h3>
                  <table>
                    {head('策略|近期退出分析|审核记录|操作')}
                    <tbody>
                      {all.map((b, id) => (
                        <tr key={id}>
                          <td>{label(id)}</td>
                          <td>{review(b.deals)}</td>
                          <td>{s.reviews[id] || '候选 · 观察'}</td>
                          <td>
                            <button className="chip" onClick={() => op('approve', { index: id })}>
                              记录复核
                            </button>{' '}
                            <button className="chip" onClick={() => op('review', { index: id })}>
                              待复核
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <h3>相关性 · 双方均有退出记录的小时，至少三组</h3>
                  <p>
                    {correlations(all.map((b) => b.deals))
                      .map((x) => x.pair + '  ' + fmt(x.r) + '（' + x.n + ' 小时）')
                      .join('　') || '重叠样本不足'}
                  </p>
                  <h3>可选 AI 复盘 · 仅发送最近成交汇总到本机 Ollama</h3>
                  <div className="tools">
                    <input
                      placeholder="本机已安装的模型名"
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                    />
                    <button
                      className="btn"
                      disabled={!model.trim()}
                      onClick={async () => {
                        setAi('分析中…');
                        try {
                          setAi((await lab!({ action: 'localReview', model: model.trim() })).text);
                        } catch {
                          setAi('未能连接本机模型，请检查 Ollama 服务和模型名。');
                        }
                      }}
                    >
                      生成分析
                    </button>
                  </div>
                  {ai && <pre>{ai}</pre>}
                  <h3>每日复盘 · 北京时间跨日生成</h3>
                  {s.reports.length ? (
                    s.reports.map((x, k) => <pre key={k}>{x}</pre>)
                  ) : (
                    <p>暂无已结束的采集日。</p>
                  )}
                </>
              )}
              {tab === 6 && m && (
                <>
                  <h3>服务器监控</h3>
                  <div className="tools">
                    CPU {m.cores} 核　{m.cpu}%　内存 {fmt((m.total - m.free) / 2 ** 30)} / {fmt(m.total / 2 ** 30)}{' '}
                    GiB　程序运行 {fmt(m.seconds / 3600)} 小时　后台异常 {m.crashes} 次
                  </div>
                  <p>
                    数据目录　{info?.dir}　可用 {fmt(d.free / 2 ** 30)} GiB　已压缩 {fmt(d.bytes / 2 ** 20)}{' '}
                    MiB　入库 {fmt(d.rows)} 条　丢弃 {d.dropped} 条　最近写入 {d.last ? at(d.last) : '—'}
                  </p>
                  <div className="tools">
                    行情上限 GiB{' '}
                    <input
                      type="number"
                      min={1}
                      max={500}
                      placeholder={String(s.cap)}
                      value={cap}
                      onChange={(e) => setCap(e.target.value)}
                    />
                    <button className="btn" disabled={!cap} onClick={() => op('cap', { cap: Number(cap) })}>
                      应用上限
                    </button>
                    <button className="btn" onClick={() => download('ledger.json', JSON.stringify(s))}>
                      导出当前快照
                    </button>
                    <button className="btn" onClick={logs}>
                      导出归档 JSONL
                    </button>
                    <button className="chip" onClick={() => send('open')}>
                      打开目录
                    </button>
                  </div>
                  <p>
                    达到上限或余量低于 1 GiB 时暂停。每小时在同库轮换 24 个检查点。当前快照包含近期信号与各账户最近
                    500 笔，归档含到期信号、旧流水及重置前账本。请定期另存。
                  </p>
                  <table>
                    {head('合约|状态|底层时段|采样点|聚合成交缺口')}
                    <tbody>
                      {s.market.map((x) => (
                        <tr key={x.symbol}>
                          <td>{x.symbol}</td>
                          <td>{x.state}</td>
                          <td>{x.period}</td>
                          <td>{x.frames}</td>
                          <td>{x.gaps}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
