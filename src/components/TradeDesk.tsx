import { ledgerStats } from '../engine/paper';
import { useState } from 'react';
import { bj, fmtSigned } from '../engine/format';
import { networkInfo, pulseSymbols, pulseStatus, flatten, setDesk, setMode, strategies } from '../state/store';
import { PaperParams } from './PaperParams';
import { useApp } from './ui';

export function TradeDesk() {
  const app = useApp();
  const [logFilter, setLogFilter] = useState<string[]>(['SCAN', 'SIGNAL', 'RISK', 'ORDER']);
  const [tab, setTab] = useState<'flow' | 'open' | 'fills' | 'ledger' | 'pulse'>('pulse');
  const [confirm, setConfirm] = useState(false);
  const signals = app.logs.filter((l) => l.tag === 'SIGNAL').length;
  const blocked = app.audit.filter((a) => a.result === '拦截').length;
  const orders = app.account.orders;
  const filled = orders.filter((o) => o.status === 'filled' || o.status === 'partial').length;
  const rate = orders.length ? (filled / orders.length) * 100 : 0;

  return (
    <section className="screen">
      <div className="pagehead">
        <div>
          <h2>交易台</h2>
          <p>双向持仓 · 全仓共享权益 · 未模拟强平 · 自动信号等待新盘口</p>
        </div>
        <div style={{ flex: 1 }} />
        <button className="btn" onClick={() => setDesk('live')}>查看实盘状态</button>
        <button
          className="btn danger"
          onClick={() => {
            if (!confirm) {
              setConfirm(true);
              window.setTimeout(() => setConfirm(false), 3000);
              return;
            }
            flatten(false);
            setConfirm(false);
          }}
        >
          {confirm ? '确认全部平仓' : '全部平仓'}
        </button>
      </div>
      <PaperParams />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 12 }}>
            <Card label="运行中的策略" value={`${strategies().filter((s) => app.modes[s.id] === 'running').length} / ${strategies().length}`} sub={app.settings.pauseNew ? "全局暂停开仓" : "盘口 / 收盘触发"} />
            <Card label="日志里的信号" value={String(signals)} sub={`审计里 ${blocked} 次拦截`} />
            <Card label="委托有结果的比例" value={orders.length ? `${rate.toFixed(1)}%` : '—'} sub="含成交、拒绝和取消" />
            <Card label="待核对订单" value="0" sub="模拟盘成交即确认，没有未知状态" />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.4fr) minmax(0,1fr)', gap: 12, flex: 1, minHeight: 0 }}>
            <div style={{ display: 'grid', gridTemplateRows: 'minmax(0,1fr) minmax(0,1fr)', gap: 12, minHeight: 0 }}>
              <div className="card" style={{ overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                <div className="pad" style={{ paddingBottom: 4 }}><h3>策略运行状态</h3></div>
                <div className="tablewrap">
                  <table>
                    <thead><tr><th>策略</th><th>合约</th><th>状态</th><th>持仓</th><th>已实现</th></tr></thead>
                    <tbody>
                      {strategies().map((s) => {
                        const mode = app.modes[s.id];
                        const held = app.account.positions.filter((p) => p.strategyId === s.id).length;
                        const pnl = app.account.trades.filter((t) => t.strategyId === s.id).reduce((sum, t) => sum + t.pnl, 0);
                        return (
                          <tr key={s.id}>
                            <td>{s.name}</td>
                            <td className="mut">{s.detail}</td>
                            <td>
                              <button className="chip" data-mode={s.id} aria-pressed={mode === 'running'} title={s.abandoned ? '已淘汰，禁止开仓' : '切换观察与模拟运行'} disabled={s.abandoned || s.defaultMode === 'research'} onClick={() => setMode(s.id, mode === 'running' ? 'observe' : 'running')}>
                                {s.abandoned ? '已淘汰' : mode === 'running' ? '● 运行' : mode === 'research' ? '研究中' : '观察 · 启动'}
                              </button>
                            </td>
                            <td>{held}</td>
                            <td className={pnl > 0 ? 'up' : pnl < 0 ? 'down' : 'dim'}>{app.account.trades.some((t) => t.strategyId === s.id) ? fmtSigned(pnl, 2) : '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="card" style={{ overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                <div className="tabs">
                  {([['pulse', '高频监控'], ['ledger', '策略对账'], ['flow', '订单流水'], ['open', '当前委托'], ['fills', '成交记录']] as const).map(([id, label]) => (
                    <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
                  ))}
                </div>
                <div className="tablewrap">
                  {tab === 'pulse' ? <>
                    <div data-network style={{ padding: '6px 12px 0', fontSize: 12, color: networkInfo().ok ? 'var(--mut)' : 'var(--warn)' }}>{networkInfo().summary}</div>
                    <p className="dim" style={{ padding: '6px 12px' }}>秒级盘口回归 · {strategies().some(s => s.id === 'book_revert') ? app.modes.book_revert === 'running' ? app.settings.pauseNew ? '全局暂停' : '模拟运行' : '观察中' : '已移除'} · 美股合约 24h 成交额前 10 · {pulseSymbols().length === 4 ? '等待实时排名' : '动态更新'}</p>
                    <table>
                      <thead><tr><th>合约</th><th>24h 成交额 U</th><th>报价距今</th><th>信号</th><th>状态</th></tr></thead>
                      <tbody>{pulseSymbols().map(symbol => {
                        const row = pulseStatus(symbol);
                        const vol = app.tickers[symbol]?.quoteVolume;
                        return <tr key={symbol}><td>{symbol}</td><td>{vol ? Math.round(vol).toLocaleString() : '—'}</td>
                          <td>{row.age == null ? '—' : row.age + ' ms'}</td><td>{row.signals}</td><td>{row.status}</td></tr>;
                      })}</tbody>
                    </table>
                  </> : tab === 'ledger' ? <>
                    <p className="dim" style={{ padding: '6px 12px' }}>最近 400 笔平仓及减仓 · 单位 USDT · 回撤按各策略已实现净盈亏计算</p>
                    <table>
                      <thead><tr><th>策略</th><th>笔数</th><th>净盈亏</th><th>手续费</th><th>资金费</th><th>最大回撤</th></tr></thead>
                      <tbody>{[...ledgerStats(app.account.trades)].map(([id, v]) => (
                        <tr key={id}><td>{id === 'manual' ? '手动' : strategies().find(s => s.id === id)?.name ?? id}</td>
                          <td>{v.count}</td><td className={v.net >= 0 ? 'up' : 'down'}>{fmtSigned(v.net, 2)}</td>
                          <td>{v.fees.toFixed(2)}</td><td>{fmtSigned(v.funding, 2)}</td><td>{v.drawdown.toFixed(2)}</td></tr>
                      ))}</tbody>
                    </table>
                    {!app.account.trades.some(t => !t.example) && <div className="empty">平仓或减仓后显示分策略账本</div>}
                  </> : <table>
                    <thead><tr><th>时间</th><th>合约</th><th>动作</th><th>状态</th><th>委托价</th><th>成交价</th><th>说明</th></tr></thead>
                    <tbody>
                      {(tab === 'open' ? orders.filter((o) => o.status === 'open') : tab === 'fills' ? orders.filter((o) => o.status === 'filled' || o.status === 'partial') : orders).slice(0, 20).map((o) => (
                        <tr key={o.id}>
                          <td className="mut num">{bj(o.createdAt).hms}</td>
                          <td>{o.symbol}</td>
                          <td><span className={`side-tag ${o.side === 'long' ? 'long' : 'short'}`}>{o.action === 'close' ? '平仓' : o.side === 'long' ? '开多' : '开空'}</span></td>
                          <td><span className={`pill ${o.status === 'rejected' ? 'a' : 'n'}`}>{statusText(o.status)}</span></td>
                          <td className="num">{o.price ?? '市价'}</td>
                          <td className="num">{o.fillPrice ?? '—'}</td>
                          <td className="mut">{o.reason}</td>
                        </tr>
                      ))}
                      {orders.length === 0 ? <tr><td colSpan={7} className="empty">还没有模拟订单。</td></tr> : null}
                    </tbody>
                  </table>}
                </div>
              </div>
            </div>
            <div className="card" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div className="pad" style={{ display: 'flex', alignItems: 'center', paddingBottom: 8, borderBottom: '1px solid var(--line)' }}>
                <h3 style={{ flex: 1 }}>实时日志</h3>
                {(['SCAN', 'SIGNAL', 'RISK', 'ORDER'] as const).map((tag) => (
                  <button key={tag} className={`chip ${logFilter.includes(tag) ? 'on' : ''}`} style={{ marginLeft: 5, height: 22 }} onClick={() => setLogFilter((cur) => cur.includes(tag) ? cur.filter((t) => t !== tag) : [...cur, tag])}>{tag}</button>
                ))}
              </div>
              <div className="scroll" style={{ padding: '10px 14px', fontFamily: 'var(--mono)', fontSize: 12, lineHeight: 1.95 }}>
                {app.logs.filter((l) => logFilter.includes(l.tag)).slice(0, 80).map((l) => (
                  <div key={l.id} className="logline">
                    <span className="dim">{bj(l.t).hms}</span>
                    <span className="tag" style={{ color: colorOf(l.tag) }}>[{l.tag}]</span>
                    <span style={{ color: 'var(--t2)' }}>{l.text}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
    </section>
  );
}

function Card({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="card pad">
      <div className="lbl">{label}</div>
      <div className="num" style={{ fontSize: 24, fontWeight: 600 }}>{value}</div>
      <div className="dim" style={{ fontSize: 11.5, marginTop: 6 }}>{sub}</div>
    </div>
  );
}
function statusText(s: string) {
  const map: Record<string, string> = { filled: '已成交', partial: '部分成交', open: '未成交', canceled: '已取消', rejected: '已拦截', submitted: '已提交' };
  return map[s] || s;
}
function colorOf(tag: string) {
  if (tag === 'SCAN') return '#8fb3ff';
  if (tag === 'SIGNAL') return '#d9b26f';
  if (tag === 'RISK') return '#e8a13c';
  return '#c9a6ff';
}
