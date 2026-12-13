import { useState } from 'react';
import { depthOf, type Analysis } from '../research/analysis';
import type { Quote } from '../research/core';

const num = (x?: number | null, d = 2) =>
  x == null ? '—' : x.toLocaleString('en-US', { maximumFractionDigits: d });
const header = (names: string) => (
  <thead>
    <tr>
      {names.split('|').map((n) => (
        <th key={n}>{n}</th>
      ))}
    </tr>
  </thead>
);
const date = (x: number) => new Date(x).toLocaleString('zh-CN', { hour12: false });
export function AnalysisPanel({
  tab,
  data: a,
  quotes,
  now,
  flow,
  run,
}: {
  tab: number;
  data: Analysis;
  quotes: Quote[];
  now: number;
  flow: { symbol: string; buy: number; sell: number; gaps: number }[];
  run: (end: number) => void;
}) {
  const [until, set] = useState('');
  if (tab === 4)
    return (
      <>
        <p>
          同向中间价变化 · 与币安永续在 1 秒内配对，每对市场最多保留 500
          组。正值表示现货较早，负值表示永续较早。仅统计两种时钟都可用的样本，不能据此推断因果。
        </p>
        <table data-lead>
          {header('合约|现货来源|配对|事件中位差 ms|到达中位差 ms|现货均早|永续均早|冲突或同时')}
          <tbody>
            {a.lead.map((x) => (
              <tr key={x.symbol + x.name}>
                <td>{x.symbol}</td>
                <td>{x.name}</td>
                <td>{x.n}</td>
                <td>{num(x.event)}</td>
                <td>{num(x.arrival)}</td>
                <td>{x.wins}</td>
                <td>{x.loss}</td>
                <td>{x.n - x.wins - x.loss}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          校时组最大往返 {num(a.rtt)} ms　时钟修正 {num(a.offset)} ms　每路最近 500 条 ·
          校正接收时间减事件时间，包含推送和时钟误差。负值、缺时间戳或未校时不计入分位数。Coinbase 为 USD
          成交触发，仅观察。
        </p>
        <table>
          {header('合约|来源|有效|P50 ms|P95 ms|P99 ms|≥3 秒|负值|缺时标或未校时')}
          <tbody>
            {a.latency.map((x) => (
              <tr key={x.symbol + x.name}>
                <td>{x.symbol}</td>
                <td>{x.name}</td>
                <td>{x.n}</td>
                <td>{num(x.p50)}</td>
                <td>{num(x.p95)}</td>
                <td>{num(x.p99)}</td>
                <td>{x.stale}</td>
                <td>{x.negative}</td>
                <td>{x.missing}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </>
    );
  if (tab === 5)
    return (
      <>
        <p>
          币安永续 · 五档挂单金额（USDT）与最近 60
          秒主动成交净额。失衡为买卖金额之差除以总额。悬停金额可查看从最优价开始的各档金额。过期或缺档不显示深度。
        </p>
        <table data-depth>
          {header('合约|买五档合计|卖五档合计|买卖分布|失衡 %|主动净额|成交缺口|状态')}
          <tbody>
            {flow.map((f) => {
              const q = quotes.find((x) => x.symbol === f.symbol && x.venue === 0);
              const current = q?.calibrated && now >= q.event && now - q.event < 3000;
              const d = q && current ? depthOf(q) : undefined;
              return (
                <tr key={f.symbol}>
                  <td>{f.symbol}</td>
                  {[0, 1].map((i) => (
                    <td key={i} title={d ? q?.levels?.map((l) => num(l[i])).join(' / ') : ''}>
                      {num(i ? d?.ask : d?.bid, 0)}
                    </td>
                  ))}
                  <td>
                    {d ? (
                      <div className="bar">
                        <i style={{ width: 50 * (1 + d.imbalance) + '%' }} />
                      </div>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{d ? num(100 * d.imbalance) : '—'}</td>
                  <td>{num(f.buy - f.sell, 0)}</td>
                  <td>{f.gaps}</td>
                  <td>{d ? '五档齐全' : current ? '缺档' : '等待新报价'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </>
    );
  const b = a.board;
  const end = until ? new Date(until).getTime() : 0;
  return (
    <>
      <div className="sources">
        回放截止（本地时间）
        <input
          type="datetime-local"
          className="field"
          style={{ width: 240 }}
          value={until}
          onChange={(e) => set(e.target.value)}
        />
        <button
          data-recompute
          className="btn"
          disabled={a.busy || !Number.isFinite(end) || end > Date.now() || end < 0}
          onClick={() => run(end)}
        >
          {a.busy ? '回放中…' : until ? '重放此前 10 分钟' : '立即重算'}
        </button>
        <span>每分钟自动更新最近 10 分钟 · 仅研究</span>
      </div>
      {a.error && <p role="alert">{a.error}</p>}
      {!b ? (
        <p>等待首批行情入库和自动回放</p>
      ) : (
        <>
          <p>
            {b.workers ? b.workers + ' 个回放线程' : '单线程回放'}　{date(b.start)} 至 {date(b.end)}　永续记录{' '}
            {num(b.rows)} 条　剔除 {num(b.excluded)} 条　每边吃单 {b.fee} bp、滑点 {b.slip}{' '}
            bp，含买卖价差，未计资金费和市场冲击。
          </p>
          <p>
            按平均扣费滑点后基点排序 · 仅开发样本。每个合约独立计算，回撤按等名义金额累计基点计算。0 / 500 ms
            为入场额外等待。未完成不纳入均值。旧版无校时标记的报价不参与。
          </p>
          {!b.results.some((r) => r.n) && <p>当前没有已完成样本，暂不排名。信号不足时不会强制成交。</p>}
          <table data-ranking>
            {header('合约|研究规则|等待 ms|信号|入场|完成|未完成|毛 bp|扣费滑点后 bp|正值 %|回撤 bp|持有秒')}
            <tbody>
              {b.results.map((x) => (
                <tr key={x.symbol + x.variant + x.delay}>
                  <td>{x.symbol}</td>
                  <td>{x.variant}</td>
                  <td>{x.delay}</td>
                  <td>{x.signals}</td>
                  <td>{x.fills}</td>
                  <td>{x.n}</td>
                  <td>{x.incomplete}</td>
                  <td>{num(x.gross)}</td>
                  <td className={x.net ? (x.net > 0 ? 'up' : 'down') : ''}>{num(x.net)}</td>
                  <td>{num(x.positive)}</td>
                  <td>{num(x.dd)}</td>
                  <td>{num(x.hold)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
