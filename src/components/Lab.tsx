import { useRef } from 'react';
import { bj, fmt, fmtSigned } from '../engine/format';
import { PARAM_LABEL, reviewActionLabel } from '../engine/review';
import { splitOf } from '../engine/backtest';
import { deletedStrategies, deleteStrategy, importStrategyFile, openReview, rerunLab, restoreStrategy, setLab, setMode, strategies, tradeKey } from '../state/store';
import type { StrategyMode } from '../engine/types';
import { LineChart } from './charts';
import { useApp } from './ui';

export function Lab() {
  const app = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const list = strategies();
  const removed = deletedStrategies();
  const strat = list.find((s) => s.id === app.labId) || list[0];
  if (!strat) {
    return (
      <section className="screen">
        <div className="pagehead">
          <div>
            <h2>策略实验室</h2>
            <p>导入只接受声明式 JSON，不执行代码，默认只观察</p>
          </div>
          <div style={{ flex: 1 }} />
          <button className="btn" onClick={() => fileRef.current?.click()}>导入策略</button>
          <input ref={fileRef} type="file" accept="application/json" hidden onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) importStrategyFile(await file.text());
          }} />
        </div>
        <div className="card">
          <div className="empty">策略都已移除。在下面放回，或导入一份声明式 JSON。历史成交还在。</div>
          {removed.length ? (
            <div className="folded">
              {removed.map((s) => (
                <div key={s.id} className="folded-row">
                  <span>{s.name}</span>
                  <button type="button" className="ghost" onClick={() => restoreStrategy(s.id)}>放回</button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </section>
    );
  }
  const pack = app.lab[strat.id];
  const eq = pack?.result.equity.map((p) => p.v) || [];
  const base = eq.find((v) => v > 0) || 1;
  const indexed = eq.map((v) => (v / base) * 100);
  const bh = pack?.result.buyHold || [];
  const bhIndexed = align(bh, indexed.length).map((v, _, arr) => {
    const b0 = arr.find((x) => x > 0) || 1;
    return (v / b0) * 100;
  });
  const dd = pack?.result.drawdown || [];

  return (
    <section className="screen">
      <div className="pagehead">
        <div>
          <h2>策略实验室</h2>
          <p>回测设置 · 单边吃单 {app.settings.takerFeeBps} bp · 滑点 {app.settings.slippageBps} bp · 资金费按已取得的结算记录计算 · 仅开发回放，非独立验证</p>
        </div>
        <div style={{ flex: 1 }} />
        <button className="btn" onClick={() => fileRef.current?.click()}>导入策略</button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json"
          hidden
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            importStrategyFile(await file.text());
          }}
        />
        {strat.timeframe !== '1m' && <button className="btn pri" onClick={() => rerunLab()}>运行回测</button>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '264px minmax(0,1fr)', gap: 12, flex: 1, minHeight: 0 }}>
        <div className="card" style={{ overflow: 'auto', display: 'flex', flexDirection: 'column' }}>
          <div className="pad" style={{ paddingBottom: 8 }}><h3>策略 <span className="r">{list.length}</span></h3></div>
          {list.map((s) => {
            const mode = app.modes[s.id];
            const selected = s.id === strat?.id;
            return (
              <div
                key={s.id}
                className={`rowbtn ${selected ? 'on' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => setLab(s.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setLab(s.id);
                  }
                }}
                style={{ display: 'block' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <b style={{ fontWeight: selected ? 600 : 500, fontSize: 12.5 }}>{s.name}</b>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <ModePill mode={mode} />
                    <button type="button" className="ghost" aria-label={`移除${s.name}`} onClick={(event) => { event.stopPropagation(); deleteStrategy(s.id); }}>移除</button>
                  </span>
                </div>
                <div className="dim" style={{ fontSize: 11.5, marginTop: 3, textAlign: 'left' }}>{s.detail}</div>
                <div className="dim" style={{ fontSize: 11, marginTop: 2, textAlign: 'left' }}>{s.source}</div>
                <ReviewLine id={s.id} />
              </div>
            );
          })}
          {removed.length ? (
            <details className="folded">
              <summary>已移除 {removed.length}</summary>
              {removed.map((s) => (
                <div key={s.id} className="folded-row">
                  <span>{s.name}</span>
                  <button type="button" className="ghost" onClick={() => restoreStrategy(s.id)}>放回</button>
                </div>
              ))}
            </details>
          ) : null}
        </div>
        {strat.timeframe === '1m' && !strat.abandoned ? (
          <div className="card pad" style={{ lineHeight: 1.7 }}>
            <h3>{strat.name} <span className="r">{app.modes[strat.id] === 'running' ? '模拟运行中' : '观察中'}</span></h3>
            <p className="mut" style={{ marginTop: 10 }}>{strat.source}</p>
            <p className="mut" style={{ marginTop: 10 }}>{strat.approximation}</p>
            <button className="btn pri" data-lab-mode={strat.id} style={{ marginTop: 16 }}
              onClick={() => setMode(strat.id, app.modes[strat.id] === 'running' ? 'observe' : 'running')}>
              {app.modes[strat.id] === 'running' ? '切换为观察' : '启动模拟'}
            </button>
            <p className="dim" style={{ marginTop: 10 }}>仅模拟。实时状态请看交易台，切回观察后不再新开仓。</p>
          </div>
        ) : null}
        {strat.abandoned ? (
          <div className="card pad" style={{ lineHeight: 1.7 }}>
            <h3>{strat.name} <span className="r">观察 · 回测后应放弃</span></h3>
            <p className="mut" style={{ marginTop: 10 }}>{strat.source}</p>
            <p className="mut" style={{ marginTop: 10 }}>{strat.approximation}</p>
            <p className="dim" style={{ marginTop: 10 }}>默认不开模拟仓。有信号时只记一条观察，不记成模拟成交。新闻尚未接入，也没有拿新闻做过回测。</p>
          </div>
        ) : null}
        {strat.role === 'filter' ? (
          <div className="card pad" style={{ lineHeight: 1.7 }}>
            <h3>{strat.name}</h3>
            <p className="mut" style={{ marginTop: 10 }}>{strat.source}</p>
            <p className="dim" style={{ marginTop: 8 }}>{strat.approximation}</p>
            <p className="mut" style={{ marginTop: 10 }}>它不单独开仓。模拟盘每次开仓前都会看最新资金费率：极负不新开空，极正不新开多。</p>
          </div>
        ) : null}
        <div style={{ display: strat.role === 'filter' || strat.abandoned || strat.timeframe === '1m' ? 'none' : 'grid', gridTemplateRows: 'auto minmax(0,1.25fr) minmax(0,1fr)', gap: 12, minHeight: 0, flex: 1 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6,1fr)', gap: 12 }}>
            <Stat label="扣费净收益" value={pack ? `${fmtSigned(pack.result.stats.netReturn, 1)}%` : '—'} tone={tone(pack?.result.stats.netReturn)} />
            <Stat label="最大回撤" value={pack ? `${fmtSigned(pack.result.stats.maxDrawdown, 1)}%` : '—'} tone="down" />
            <Stat label="交易次数" value={pack ? String(pack.result.stats.trades) : '—'} />
            <Stat label="胜率" value={pack ? `${pack.result.stats.winRate.toFixed(1)}%` : '—'} />
            <Stat label="盈亏比" value={pack ? (Number.isFinite(pack.result.stats.payoff) ? pack.result.stats.payoff.toFixed(2) : '—') : '—'} />
            <Stat label="双倍成本后" value={pack ? `${fmtSigned(pack.doubled.stats.netReturn, 1)}%` : '—'} tone={tone(pack?.doubled.stats.netReturn)} />
          </div>
          <div className="card" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 300px', minHeight: 0, overflow: 'hidden' }}>
            <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, borderRight: '1px solid var(--line)' }}>
              <div className="pad" style={{ display: 'flex', alignItems: 'center', paddingBottom: 4 }}>
                <h3 style={{ flex: 1 }}>{strat.name} · 权益与回撤</h3>
                <span style={{ fontSize: 11.5, color: 'var(--acc)' }}>━ 策略</span>
                <span style={{ fontSize: 11.5, color: 'var(--t3)', marginLeft: 8 }}>┄ 买入持有</span>
              </div>
              <div style={{ flex: 1, minHeight: 0, padding: '0 4px 0 12px' }}>
                {indexed.length > 1 ? (
                  <LineChart
                    series={[
                      { v: bhIndexed, c: '#6b7280', w: 1.2, dash: [4, 4] },
                      { v: indexed, c: '#d9b26f', w: 1.8, fill: 'rgba(217,178,111,.18)' },
                    ]}
                    format={(v) => v.toFixed(0)}
                  />
                ) : <div className="empty">K 线不够，还不能画权益曲线。</div>}
              </div>
              <div style={{ height: 86, padding: '0 4px 6px 12px', borderTop: '1px solid var(--line)' }}>
                {dd.length > 1 ? <LineChart series={[{ v: dd, c: '#2bb58a', w: 1.2, fill: 'rgba(43,181,138,.25)' }]} zero format={(v) => `${v.toFixed(1)}%`} /> : null}
              </div>
              <div className="splitbar">
                <div style={{ flex: 6, background: 'rgba(143,179,255,.18)', color: '#b9ceff' }}>训练 60%</div>
                <div style={{ flex: 2, background: 'rgba(217,178,111,.18)', color: '#e6cda0' }}>顺序验证 20%</div>
                <div style={{ flex: 2, background: 'rgba(201,166,255,.18)', color: '#dcc8ff' }}>尾段回放 20%</div>
              </div>
            </div>
            <div className="pad scroll">
              <h3>上线前体检 <span className="r">9 项</span></h3>
              {(pack?.checks || []).map((c) => (
                <div key={c.name} style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '8px 0', borderBottom: '1px solid var(--line)', fontSize: 12.5 }}>
                  <span className={`check ${c.status === '通过' ? 'ok' : 'warn'}`}>{c.status === '通过' ? '✓' : '!'}</span>
                  <span className="mut" style={{ flex: 1 }} title={c.detail}>{c.name}</span>
                  <span className="num" style={{ fontSize: 12 }}>{c.name.startsWith('样本') ? c.detail : c.status}</span>
                </div>
              ))}
              <div style={{ marginTop: 8 }}>
                <button className="chip" disabled={strat.abandoned || strat.defaultMode === 'research'} onClick={() => setMode(strat.id, app.modes[strat.id] === 'running' ? 'observe' : 'running')}>
                  {app.modes[strat.id] === 'running' ? '模拟盘：运行中' : app.modes[strat.id] === 'research' ? '研究中，不能直接开仓' : '模拟盘：观察'}
                </button>
                <div className="dim" style={{ marginTop: 8, fontSize: 12, lineHeight: 1.5 }}>
                  {strat.imported ? '导入策略默认只观察。切到运行才会开模拟仓，不会发真实订单。' : ''}
                  {paramText(strat.params, app.paramOverrides[strat.id])}
                </div>
              </div>
            </div>
          </div>
          <div className="card" style={{ overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            <div className="pad" style={{ display: 'flex', paddingBottom: 2 }}>
              <h3 style={{ flex: 1 }}>逐笔交易 <span className="r">点击任意一笔，跳到对应 K 线复盘</span></h3>
            </div>
            <div className="tablewrap">
              <table>
                <thead><tr><th>合约</th><th>方向</th><th>区间</th><th>信号时间</th><th>开仓价</th><th>平仓价</th><th>手续费</th><th>资金费</th><th>净盈亏</th><th>出场原因</th></tr></thead>
                <tbody>
                  {(pack?.result.trades || []).slice(-8).reverse().map((t) => (
                    <tr key={t.id} onClick={() => openReview(tradeKey(t))} style={{ cursor: 'pointer' }}>
                      <td>{t.symbol}</td>
                      <td><span className={`side-tag ${t.side === 'long' ? 'long' : 'short'}`}>{t.side === 'long' ? '多' : '空'}</span></td>
                      <td className="mut">{pack ? splitOf(t.openedAt, pack.result.window) : ''}</td>
                      <td className="mut">{bj(t.signalAt).short}</td>
                      <td className="num">{fmt(t.entry, 2)}</td>
                      <td className="num">{fmt(t.exit, 2)}</td>
                      <td className="num">{fmt(t.fee, 2)}</td>
                      <td className="num">{fmtSigned(t.funding, 2)}</td>
                      <td className={t.pnl >= 0 ? 'up' : 'down'}>{fmtSigned(t.pnl, 2)}</td>
                      <td className="mut">{t.exitReason}</td>
                    </tr>
                  ))}
                  {!pack?.result.trades.length ? <tr><td colSpan={10} className="empty">这次回测没有成交。样本只有快照里的一段 K 线，慢策略的笔数会很少。</td></tr> : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'up' | 'down' }) {
  return (
    <div className="card pad" style={{ padding: '12px 14px' }}>
      <div className="lbl">{label}</div>
      <div className={`num ${tone || ''}`} style={{ fontSize: 22, fontWeight: 600 }}>{value}</div>
    </div>
  );
}
function tone(n?: number): 'up' | 'down' | undefined {
  if (n == null) return undefined;
  return n >= 0 ? 'up' : 'down';
}
function ReviewLine({ id }: { id: string }) {
  const app = useApp();
  const item = app.review.items.find((row) => row.strategyId === id);
  if (!item) return null;
  return <div className="dim" style={{ fontSize: 11, marginTop: 3, textAlign: 'left' }}>{reviewActionLabel(item.action)}</div>;
}

function paramText(base: Record<string, number>, patch?: Record<string, number>): string {
  const params = { ...base, ...(patch || {}) };
  const parts = Object.entries(params).map(([key, value]) => `${PARAM_LABEL[key] || key} ${value}`);
  return parts.length ? `当前参数：${parts.join('，')}` : '';
}

function ModePill({ mode }: { mode: StrategyMode }) {
  const label = mode === 'running' ? '运行' : mode === 'research' ? '研究中' : '观察';
  const kind = mode === 'research' ? 'a' : 'n';
  return <span className={`pill ${kind}`}>{label}</span>;
}
function align(values: number[], n: number): number[] {
  if (!values.length || n < 2) return values;
  return Array.from({ length: n }, (_, i) => values[Math.min(values.length - 1, Math.round((i / (n - 1)) * (values.length - 1)))]);
}
