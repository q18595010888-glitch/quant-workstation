import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_POSITION_COLUMNS,
  POSITION_COLUMN_IDS,
  POSITION_COLUMN_LABEL,
  columnLocked,
  sanitizePositionColumns,
  type PositionColumnId,
} from '../engine/columns';
import { bjMidnight, fmt, priceDigits, bj } from '../engine/format';
import { liquidationDistance, marginRatio, paperLiquidation } from '../engine/liquidation';
import { RISK, sameDirectionCorrelated, singleTradeCap } from '../engine/risk';
import { strategyById } from '../engine/strategies';
import type { Position } from '../engine/types';
import {
  accountEquity,
  candlesOf,
  changePct,
  corrOf,
  lastPrice,
  markPrice,
  positionUpnl,
  setChartSymbol,
  specOf,
  updateSettings,
} from '../state/store';
import { LineChart } from './charts';
import { Big, Money, Pct, Seg, Sym, WatchSpark, useApp } from './ui';

const RANGES = [
  { id: '24h' as const, label: '今日' },
  { id: '7d' as const, label: '7 天' },
  { id: '30d' as const, label: '30 天' },
  { id: 'all' as const, label: '全部' },
];

export function Overview() {
  const app = useApp();
  const equity = accountEquity();
  const start = app.account.equity[0]?.v || equity;
  const day0 = bjMidnight(app.clock);
  const realized = app.account.trades.filter((t) => t.closedAt >= day0).reduce((s, t) => s + t.pnl, 0);
  const closedToday = app.account.trades.filter((t) => t.closedAt >= day0).length;
  const upnl = app.account.positions.reduce((s, p) => s + positionUpnl(p.symbol), 0);
  const margin = app.account.positions.reduce((s, p) => s + p.margin, 0);
  const planned = app.account.positions.reduce((s, p) => s + p.plannedLoss, 0);
  const maxOne = app.account.positions.reduce((m, p) => Math.max(m, p.plannedLoss), 0);
  let corrSum = 0;
  for (const p of app.account.positions) {
    const peers = app.account.positions.filter((o) => o.symbol !== p.symbol && sameDirectionCorrelated(p.symbol, o.symbol, p.side, o.side, corrOf));
    if (!peers.length) continue;
    corrSum = Math.max(corrSum, p.plannedLoss + peers.reduce((s, o) => s + o.plannedLoss, 0));
  }
  const hyn = corrOf('SKHYNIXUSDT', 'SAMSUNGUSDT');
  const btcEth = corrOf('BTCUSDT', 'ETHUSDT');
  const span = app.settings.overviewRange === '24h' ? 86_400_000 : app.settings.overviewRange === '7d' ? 7 * 86_400_000 : app.settings.overviewRange === '30d' ? 30 * 86_400_000 : Infinity;
  const curve = app.account.equity.filter((p) => app.clock - p.t <= span);
  const series = curve.length >= 2 ? curve.map((p) => p.v) : [start, equity];
  const columns = sanitizePositionColumns(app.settings.positionColumns);
  const cap = singleTradeCap(equity);
  const bars = [
    ['单笔计划亏损', maxOne, cap, maxOne / cap > 0.9],
    ['同向相关合计', corrSum, cap * RISK.corrMultiple, corrSum / (cap * RISK.corrMultiple) > 0.9],
    ['全部计划亏损', planned, cap * 4, false],
  ] as const;

  return (
    <section className="screen">
      <div className="pagehead">
        <div>
          <h2>总览</h2>
          <p>{app.account.example ? '示例账本 · 开仓价来自预览稿，浮动盈亏按当前公开价估算' : '模拟账户 · 今日从 00:00（北京时间）起算'}</p>
        </div>
        <div className="spacer" />
        <Seg value={app.settings.overviewRange} options={RANGES} onChange={(overviewRange) => updateSettings({ overviewRange })} />
        <button className="btn danger" onClick={() => updateSettings({ pauseNew: !app.settings.pauseNew })}>
          {app.settings.pauseNew ? '已暂停开新仓' : '暂停开新仓'}
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr 1fr 1fr 1.25fr', gap: 12 }}>
        <div className="card pad">
          <div className="lbl">账户权益（USDT）</div>
          <Big value={equity} />
          <div style={{ marginTop: 8 }}>
            <span className={`pill ${equity - start >= 0 ? 'up' : 'down'}`}>
              {equity - start >= 0 ? '▲ +' : '▼ −'}
              {fmt(Math.abs(equity - start), 2)} · {start ? (((equity - start) / start) * 100).toFixed(2) : '0.00'}%
            </span>{' '}
            <span className="dim" style={{ fontSize: 11.5 }}>较初始</span>
          </div>
        </div>
        <div className="card pad">
          <div className="lbl">今日已实现净盈亏</div>
          <Big value={realized} sign />
          <div className="dim" style={{ marginTop: 8, fontSize: 11.5 }}>已扣手续费与资金费 · {closedToday} 笔平仓</div>
        </div>
        <div className="card pad">
          <div className="lbl">当前浮盈 / 浮亏</div>
          <Big value={upnl} sign />
          <div className="dim" style={{ marginTop: 8, fontSize: 11.5 }}>多单按买一、空单按卖一估算</div>
        </div>
        <div className="card pad">
          <div className="lbl">可用余额</div>
          <Big value={app.account.wallet} />
          <div className="dim" style={{ marginTop: 8, fontSize: 11.5 }}>占用保证金 {fmt(margin, 2)}</div>
        </div>
        <div className="card pad">
          <div className="lbl">持仓数</div>
          <div className="big num">{app.account.positions.length}</div>
          <div className="dim" style={{ marginTop: 8, fontSize: 11.5 }}>不设笔数上限 · 先定计划亏损</div>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 372px', gap: 12, flex: 1, minHeight: 0 }}>
        <div style={{ display: 'grid', gridTemplateRows: 'minmax(0,1.15fr) minmax(0,1fr)', gap: 12, minHeight: 0 }}>
          <div className="card" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <div className="pad" style={{ display: 'flex', alignItems: 'center', paddingBottom: 6 }}>
              <h3 style={{ flex: 1 }}>权益曲线</h3>
              <Seg
                value={app.settings.overviewRange === '24h' ? '24h' : app.settings.overviewRange}
                options={[
                  { id: '24h', label: '24 小时' },
                  { id: '7d', label: '7 天' },
                  { id: '30d', label: '30 天' },
                ]}
                onChange={(overviewRange) => updateSettings({ overviewRange })}
              />
            </div>
            <div style={{ flex: 1, minHeight: 0, padding: '0 8px 8px 14px' }}>
              <LineChart series={[{ v: series, c: 'var(--acc)', w: 1.8, fill: 'rgba(217,178,111,.22)' }]} format={(v) => fmt(v, 0)} />
            </div>
          </div>
          <div className="card" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
            <div className="pad" style={{ display: 'flex', alignItems: 'center', gap: 8, paddingBottom: 4 }}>
              <h3 style={{ flex: 1 }}>当前持仓</h3>
              <span className="chip">全部策略</span>
              <ColumnPicker columns={columns} />
            </div>
            <div className="tablewrap">
              <table>
                <thead>
                  <tr>
                    {columns.map((id) => (
                      <th key={id} title={id === 'liq' ? '模拟估算：逐仓保证金被浮亏打穿时的价格。不含维持保证金，也不含强平手续费。' : undefined}>
                        {POSITION_COLUMN_LABEL[id]}
                        {id === 'liq' ? <span className="dim"> 估</span> : null}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {app.account.positions.length === 0 ? (
                    <tr><td colSpan={columns.length} className="empty">还没有模拟持仓。到行情页下单，风控不通过会被拒绝，不会送到交易所。</td></tr>
                  ) : app.account.positions.map((p) => (
                    <tr key={p.id} onClick={() => setChartSymbol(p.symbol)} style={{ cursor: 'pointer' }}>
                      {columns.map((id) => <td key={id}>{positionCell(id, p)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateRows: 'auto minmax(0,1fr)', gap: 12, minHeight: 0 }}>
          <div className="card pad">
            <h3>风险占用 <span className="r">按计划止损计</span></h3>
            {bars.map(([name, used, cap, hot]) => (
              <div key={name} style={{ marginTop: 13 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                  <span className="mut">{name}</span>
                  <span className="num"><b>{used.toFixed(1)} U</b> <span className="dim">/ {cap} U</span></span>
                </div>
                <div className="bar"><i className={hot ? 'hot' : ''} style={{ width: `${Math.min(100, (used / cap) * 100)}%` }} /></div>
              </div>
            ))}
            <div className="note">
              海力士与三星近 160 小时相关性 {hyn == null ? '样本不足' : hyn.toFixed(2)}，BTC 与 ETH {btcEth == null ? '样本不足' : btcEth.toFixed(2)}。同向相关仓位的计划亏损合并，合计不超过单笔的 2 倍。单笔默认是权益的 0.5%。
            </div>
          </div>
          <div className="card" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
            <div className="pad" style={{ paddingBottom: 6 }}><h3>自选合约 <span className="r">24 小时</span></h3></div>
            <div className="scroll">
              {app.watch.map((s) => (
                <button key={s} className="rowbtn" onClick={() => setChartSymbol(s)} style={{ display: 'grid', gridTemplateColumns: '1fr 84px 92px' }}>
                  <Sym symbol={s} />
                  <WatchSpark symbol={s} />
                  <div style={{ textAlign: 'right' }} className="num">
                    <div>{lastPrice(s) ? fmt(lastPrice(s), 2) : '—'}</div>
                    <div style={{ fontSize: 11.5 }}>{candlesOf(s, '1h').length ? <Pct value={changePct(s)} /> : <span className="dim">无快照</span>}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function ColumnPicker({ columns }: { columns: PositionColumnId[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const custom = columns.join() !== DEFAULT_POSITION_COLUMNS.join();
  const toggle = (id: PositionColumnId) => {
    if (columnLocked(id)) return;
    const next = columns.includes(id) ? columns.filter((item) => item !== id) : [...columns, id];
    updateSettings({ positionColumns: sanitizePositionColumns(next) });
  };
  return (
    <div className="colbox" ref={box}>
      <button type="button" className={`chip ${open || custom ? 'on' : ''}`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((value) => !value)}>
        列{custom ? ` ${columns.length}` : ''}
      </button>
      {open ? (
        <div className="colpop" role="dialog" aria-label="选择持仓列">
          <div className="colpop-head">
            <b>显示的列</b>
            <button type="button" className="ghost" onClick={() => updateSettings({ positionColumns: [...DEFAULT_POSITION_COLUMNS] })}>恢复默认</button>
          </div>
          <div className="colgrid">
            {POSITION_COLUMN_IDS.map((id) => (
              <label key={id} className="colpick">
                <input type="checkbox" checked={columns.includes(id)} disabled={columnLocked(id)} onChange={() => toggle(id)} />
                <span>{POSITION_COLUMN_LABEL[id]}{id === 'liq' ? ' · 估' : ''}</span>
              </label>
            ))}
          </div>
          <p className="dim">强平价格按这笔逐仓保证金被浮亏打穿来估算。</p>
        </div>
      ) : null}
    </div>
  );
}

function positionCell(id: PositionColumnId, pos: Position) {
  const mark = markPrice(pos.symbol, pos.side);
  const upnl = positionUpnl(pos.symbol);
  const digits = priceDigits(specOf(pos.symbol));
  if (id === 'symbol') return <Sym symbol={pos.symbol} />;
  if (id === 'strategy') return <span className="mut">{pos.example ? '示例' : strategyById(pos.strategyId || '')?.name || pos.strategyId || '手动'}</span>;
  if (id === 'side') return <span className={`side-tag ${pos.side === 'long' ? 'long' : 'short'}`}>{pos.side === 'long' ? '多' : '空'}</span>;
  if (id === 'leverage') return <span className="num">{pos.leverage}x 逐仓</span>;
  if (id === 'qty') return <span className="num">{fmt(pos.qty, pos.qty >= 1 ? 3 : 4)}</span>;
  if (id === 'entry') return <span className="num">{fmt(pos.entry, digits)}</span>;
  if (id === 'mark') return <span className="num">{mark ? fmt(mark, digits) : '—'}</span>;
  if (id === 'notional') return <span className="num">{mark ? fmt(pos.qty * mark, 2) : '—'}</span>;
  if (id === 'margin') return <span className="num">{fmt(pos.margin, 2)}</span>;
  if (id === 'marginRatio') {
    const ratio = marginRatio(pos.margin, upnl, pos.qty, mark);
    return <span className="num">{ratio == null ? '—' : `${(ratio * 100).toFixed(1)}%`}</span>;
  }
  if (id === 'stop') return <span className="num">{fmt(pos.stop, digits)}</span>;
  if (id === 'target') return <span className="num">{fmt(pos.target, digits)}</span>;
  if (id === 'liq') {
    const liq = paperLiquidation(pos);
    return <span className="num" title="模拟估算">{liq == null ? '打不穿' : fmt(liq, digits)}</span>;
  }
  if (id === 'liqDist') {
    const dist = liquidationDistance(pos.side, mark, paperLiquidation(pos));
    if (dist == null) return <span className="dim">—</span>;
    return <span className={`num ${dist < 0 ? 'down' : ''}`} style={dist >= 0 && dist < 0.05 ? { color: 'var(--warn)' } : undefined}>{(dist * 100).toFixed(1)}%</span>;
  }
  if (id === 'planned') return <span className="num">{pos.plannedLoss.toFixed(1)} U</span>;
  if (id === 'upnl') return <Money value={upnl} />;
  if (id === 'funding') return <Money value={pos.funding} />;
  return <span className="mut">{bj(pos.openedAt).short}</span>;
}
