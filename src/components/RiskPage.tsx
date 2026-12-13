import { useState } from 'react';
import { logReturns, pearson } from '../engine/correlation';
import { bj, symbolView } from '../engine/format';
import { RISK, singleTradeCap } from '../engine/risk';
import { candlesOf, flatten } from '../state/store';
import { Heatmap } from './charts';
import { useApp } from './ui';

const HEAT = ['BTCUSDT', 'ETHUSDT', 'NVDAUSDT', 'TSLAUSDT', 'MUUSDT', 'SKHYNIXUSDT', 'SAMSUNGUSDT', 'QQQUSDT'];

export function RiskPage() {
  const app = useApp();
  const [tab, setTab] = useState<'audit' | 'block' | 'recon'>('audit');
  const [confirm, setConfirm] = useState(false);
  const names = HEAT.map((s) => symbolView(s).name);
  const returns = HEAT.map((s) => logReturns(candlesOf(s, '1h').map((c) => c.c)));
  const matrix = returns.map((a) => returns.map((b) => (a.length && b.length ? pearson(a, b) : null)));
  const sample = Math.min(...returns.map((r) => r.length).filter((n) => n > 0), 160);
  const planned = app.account.positions.reduce((s, p) => s + p.plannedLoss, 0);
  const maxOne = app.account.positions.reduce((m, p) => Math.max(m, p.plannedLoss), 0);
  const cap = singleTradeCap(app.account.wallet + app.account.positions.reduce((s, p) => s + p.margin, 0));
  const cards = [
    ['单笔计划亏损', '0.5%', `上限 ${cap.toFixed(2)} U`, maxOne / Math.max(cap, 1e-9)],
    ['同向相关合计', `${RISK.corrMultiple} 倍`, `上限 ${(cap * RISK.corrMultiple).toFixed(2)} U`, 0],
    ['当前最大一笔', `${maxOne.toFixed(1)} U`, `全部计划 ${planned.toFixed(1)} U`, maxOne / Math.max(cap, 1e-9)],
    ['浮亏不加仓', '禁止', '止盈后不立刻反手', 0],
  ] as const;
  const rows = tab === 'block' ? app.audit.filter((a) => a.result === '拦截') : app.audit;

  function exportAudit() {
    const blob = new Blob([JSON.stringify(app.audit, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'audit.json';
    a.click();
  }

  return (
    <section className="screen">
      <div className="pagehead">
        <div>
          <h2>风控与日志</h2>
          <p>风控由程序执行，策略、AI 和复盘都不能修改这些上限</p>
        </div>
        <div style={{ flex: 1 }} />
        <button className="btn" onClick={exportAudit}>导出审计记录</button>
        <button className="btn danger" onClick={() => {
          if (!confirm) { setConfirm(true); window.setTimeout(() => setConfirm(false), 3000); return; }
          flatten(true);
          setConfirm(false);
        }}>{confirm ? '确认停止并平掉模拟仓' : '停止并平掉本程序仓位'}</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 12 }}>
        {cards.map(([a, b, c, p]) => (
          <div key={a} className="card pad">
            <div className="lbl">{a}</div>
            <div className="num" style={{ fontSize: 24, fontWeight: 600 }}>{b}</div>
            <div style={{ margin: '10px 0 6px' }} className="bar"><i style={{ width: `${Math.min(100, p * 100)}%` }} /></div>
            <div className="dim num" style={{ fontSize: 11.5 }}>{c}</div>
          </div>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '420px minmax(0,1fr)', gap: 12, flex: 1, minHeight: 0 }}>
        <div style={{ display: 'grid', gridTemplateRows: 'auto minmax(0,1fr)', gap: 12, minHeight: 0 }}>
          <div className="card pad">
            <h3>杠杆 <span className="r">逐仓</span></h3>
            <div className="levgrid">
              {[['先定亏损', '0.5%'], ['再算数量', '止损'], ['杠杆只为放下', '上限内']].map(([a, b]) => (
                <div key={a}><div className="dim" style={{ fontSize: 11.5 }}>{a}</div><div className="num" style={{ fontSize: 18, fontWeight: 600, marginTop: 4, color: 'var(--acc)' }}>{b}</div></div>
              ))}
            </div>
            <div className="mut" style={{ fontSize: 12, marginTop: 10, lineHeight: 1.6 }}>杠杆是结果：数量按止损距离和 0.5% 权益算出来，杠杆只需要够放下这个数量，并且不超过合约上限。不再使用按止损距离固定的 10 倍、7 倍、5 倍。</div>
          </div>
          <div className="card pad" style={{ overflow: 'auto' }}>
            <h3>相关性 <span className="r">近 {sample || '—'} 根 1 小时收益</span></h3>
            <Heatmap names={names} matrix={matrix} />
            <div className="dim" style={{ fontSize: 11.5, lineHeight: 1.6 }}>颜色越暖，走势越同步。BTC 与 ETH、海力士与三星，同向时计划亏损合并，合计不超过单笔的 2 倍。相关系数达到 0.8 的其他同向仓位同样合并。</div>
          </div>
        </div>
        <div className="card" style={{ overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <div className="tabs">
            <button className={tab === 'audit' ? 'on' : ''} onClick={() => setTab('audit')}>审计时间线</button>
            <button className={tab === 'block' ? 'on' : ''} onClick={() => setTab('block')}>拦截记录 {app.audit.filter((a) => a.result === '拦截').length}</button>
            <button className={tab === 'recon' ? 'on' : ''} onClick={() => setTab('recon')}>对账</button>
          </div>
          {tab === 'recon' ? (
            <div className="pad" style={{ lineHeight: 1.7 }}>
              <h3>本地模拟仓与交易所</h3>
              <p className="mut" style={{ marginTop: 10 }}>本地模拟持仓 {app.account.positions.length} 笔。交易所持仓未查询。这个版本没有用户数据流，也不会因为“对不上”去改本地账。实盘通道不存在，所以不会冻结一笔并不存在的交易所委托。</p>
              <table style={{ marginTop: 12 }}>
                <thead><tr><th>合约</th><th>本地方向</th><th>数量</th><th>交易所</th></tr></thead>
                <tbody>
                  {app.account.positions.map((p) => (
                    <tr key={p.id}><td>{p.symbol}</td><td>{p.side === 'long' ? '多' : '空'}</td><td>{p.qty}</td><td className="dim">未连接</td></tr>
                  ))}
                  {app.account.positions.length === 0 ? <tr><td colSpan={4} className="empty">本地也没有持仓。</td></tr> : null}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="tablewrap">
              <table>
                <thead><tr><th>时间</th><th>合约</th><th>事件</th><th>结果</th><th>原因</th><th>耗时</th></tr></thead>
                <tbody>
                  {rows.slice(0, 40).map((r) => (
                    <tr key={r.id}>
                      <td className="mut num">{bj(r.t).hms}</td>
                      <td>{r.symbol}</td>
                      <td>{r.event}</td>
                      <td><span className={`pill ${r.result === '拦截' ? 'a' : r.result === '未成交' ? 'n' : 'down'}`}>{r.result}</span></td>
                      <td className="mut" style={{ textAlign: 'right' }}>{r.reason}</td>
                      <td className="dim num">{r.ms == null ? '—' : `${r.ms} ms`}</td>
                    </tr>
                  ))}
                  {rows.length === 0 ? <tr><td colSpan={6} className="empty">还没有审计记录。下一次模拟下单或风控拒绝会记在这里。</td></tr> : null}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
