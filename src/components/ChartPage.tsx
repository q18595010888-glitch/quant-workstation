import { useEffect, useMemo, useState } from 'react';
import { fmt, priceDigits, symbolView } from '../engine/format';
import { quoteOrder, snapFrom } from '../engine/paper';
import type { OrderType, Side, Timeframe } from '../engine/types';
import {
  accountEquity,
  candlesOf,
  changePct,
  closeSymbol,
  corrOf,
  lastPrice,
  loadChartCandles,
  placeOrder,
  positionUpnl,
  setChartSymbol,
  specOf,
  toggleWatch,
} from '../state/store';
import { CandleChart, type Mark } from './charts';
import { Pct, Seg, Sym, useApp } from './ui';

const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'crypto', label: '加密' },
  { id: 'us', label: '美股' },
  { id: 'kr', label: '韩股' },
] as const;

export function ChartPage() {
  const app = useApp();
  const symbol = app.chartSymbol;
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('all');
  const [q, setQ] = useState('');
  const [tf, setTf] = useState<Timeframe>('4h');
  const [vol, setVol] = useState(true);
  const [side, setSide] = useState<Side>('long');
  const [type, setType] = useState<OrderType>('limit');
  const [price, setPrice] = useState('');
  const [stop, setStop] = useState('');
  const [target, setTarget] = useState('');
  const [qty, setQty] = useState('');
  const [autoQty, setAutoQty] = useState(true);
  const [fok, setFok] = useState(false);
  const [tab, setTab] = useState<'pos' | 'open' | 'hist' | 'sig'>('pos');

  useEffect(() => {
    void loadChartCandles(symbol, tf);
  }, [symbol, tf]);

  useEffect(() => {
    const px = lastPrice(symbol);
    if (!(px > 0)) return;
    const spec = specOf(symbol);
    const digits = priceDigits(spec);
    setPrice(px.toFixed(digits));
    setStop((px * (side === 'long' ? 0.992 : 1.008)).toFixed(digits));
    setTarget((px * (side === 'long' ? 1.016 : 0.984)).toFixed(digits));
    setAutoQty(true);
    // 只在切换合约时重设票据，避免行情跳动改掉用户正在输入的价格。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  const candles = candlesOf(symbol, tf);
  const spec = specOf(symbol);
  const digits = priceDigits(spec);
  const px = lastPrice(symbol);
  const draft = {
    symbol,
    side,
    type,
    price: Number(price) || px,
    trigger: type === 'stop' ? Number(price) || px : null,
    qty: Number(qty) || 0,
    stop: Number(stop) || 0,
    target: Number(target) || 0,
    fok,
    strategyId: null,
    autoQty,
  };
  const quote = useMemo(
    () =>
      quoteOrder(app.account, draft, {
        spec,
        snap: snapFrom(px || Number(price) || 0, app.depth),
        pauseNew: app.settings.pauseNew,
        corr: corrOf,
        slippage: app.settings.slippageBps / 10_000,
        equity: accountEquity(),
        hedgeMode: true,
        leverageMin: app.settings.leverageMin,
        leverageMax: app.settings.leverageMax,
        maxMargin: app.settings.maxMargin,
        takerFee: app.settings.takerFeeBps / 10_000,
      }),
    // draft fields are listed explicitly
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [app.account, app.depth, app.settings.pauseNew, app.settings.slippageBps, app.settings.leverageMin, app.settings.leverageMax, app.settings.maxMargin, app.settings.takerFeeBps, symbol, side, type, price, stop, target, qty, autoQty, fok, px, app.marketEpoch],
  );

  useEffect(() => {
    if (autoQty) setQty(quote.qty ? String(quote.qty) : '');
  }, [autoQty, quote.qty, symbol, stop, side]);

  const list = app.catalog.filter((s) => (filter === 'all' ? true : s.group === filter));
  const query = q.trim().toUpperCase();
  const shown = list
    .filter((s) => !query || s.symbol.includes(query) || s.base.toUpperCase().includes(query) || symbolView(s.symbol, s.group).name.toUpperCase().includes(query))
    .sort((a, b) => {
      const ia = app.watch.indexOf(a.symbol);
      const ib = app.watch.indexOf(b.symbol);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      return a.symbol.localeCompare(b.symbol);
    });

  const pos = app.account.positions.find((p) => p.symbol === symbol && p.side === side);
  const hlines = [
    { p: quote.fill || px, c: 'var(--acc)' },
    { p: Number(stop) || 0, c: (Number(stop) || 0) >= (quote.fill || px) ? 'var(--up)' : 'var(--down)' },
    { p: Number(target) || 0, c: (Number(target) || 0) >= (quote.fill || px) ? 'var(--up)' : 'var(--down)' },
  ].filter((l) => l.p > 0);
  const marks: Mark[] = app.account.trades
    .filter((t) => t.symbol === symbol)
    .flatMap((t) => {
      const ei = candles.findIndex((c) => c.t <= t.openedAt && t.openedAt < c.t + barMs(tf));
      const xi = candles.findIndex((c) => c.t <= t.closedAt && t.closedAt < c.t + barMs(tf));
      const out: Mark[] = [];
      if (ei >= 0) out.push({ index: ei, kind: t.side === 'long' ? 'buy' : 'short', t: t.side === 'long' ? '开多' : '开空' });
      if (xi >= 0) out.push({ index: xi, kind: t.side === 'long' ? 'sell' : 'cover', t: t.side === 'long' ? '平多' : '平空' });
      return out;
    });

  const asks = [...(app.depth?.asks || [])].slice(0, 8).reverse();
  const bids = (app.depth?.bids || []).slice(0, 8);
  const askCum = cum(asks.map((l) => l.qty));
  const bidCum = cum(bids.map((l) => l.qty));
  const bestAsk = app.depth?.asks[0]?.price;
  const bestBid = app.depth?.bids[0]?.price;
  const spread = bestAsk != null && bestBid != null ? bestAsk - bestBid : null;

  const chg = changePct(symbol);
  const view = symbolView(symbol, spec.group);

  return (
    <section className="screen">
      <div style={{ display: 'grid', gridTemplateColumns: '236px minmax(0,1fr) 300px', gap: 12, flex: 1, minHeight: 0 }}>
        <div className="card" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div className="pad" style={{ paddingBottom: 8 }}>
            <h3>合约列表 <span className="r">{shown.length}</span></h3>
            <input className="search" placeholder="搜索代码" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="seg" style={{ marginTop: 8, width: '100%', display: 'flex' }}>
              {FILTERS.map((f) => (
                <button key={f.id} className={filter === f.id ? 'on' : ''} style={{ flex: 1 }} onClick={() => setFilter(f.id)}>{f.label}</button>
              ))}
            </div>
          </div>
          <div className="scroll">
            {shown.slice(0, 80).map((s) => (
              <div key={s.symbol} className={`rowbtn ${s.symbol === symbol ? 'on' : ''}`} style={{ display: 'flex' }}>
                <button className="star" style={{ color: app.watch.includes(s.symbol) ? 'var(--acc)' : undefined }} onClick={() => toggleWatch(s.symbol)} aria-label="自选">
                  {app.watch.includes(s.symbol) ? '★' : '☆'}
                </button>
                <button style={{ flex: 1, display: 'flex', justifyContent: 'space-between', background: 'transparent', border: 0, color: 'inherit', alignItems: 'center' }} onClick={() => setChartSymbol(s.symbol)}>
                  <Sym symbol={s.symbol} />
                  <div style={{ textAlign: 'right' }} className="num">
                    <div>{lastPrice(s.symbol) ? fmt(lastPrice(s.symbol), 2) : '—'}</div>
                    <div style={{ fontSize: 11.5 }}>{lastPrice(s.symbol) ? <Pct value={changePct(s.symbol)} /> : null}</div>
                  </div>
                </button>
              </div>
            ))}
            {shown.length > 80 ? <div className="empty">还有 {shown.length - 80} 个合约，缩小搜索范围。</div> : null}
          </div>
          <div style={{ marginTop: 'auto', padding: '12px 16px', borderTop: '1px solid var(--line)', fontSize: 11.5, color: 'var(--t3)', lineHeight: 1.6 }}>
            美股与韩股合约在对应市场休市时仍可交易，但盘口可能变薄，下单前会检查点差。清单来自币安 U 本位公开 exchangeInfo，分组是加密 / 美股 EQUITY / 韩股 KR_EQUITY。
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateRows: 'minmax(0,1fr) 196px', gap: 12, minHeight: 0 }}>
          <div className="card" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
              <Sym symbol={symbol} />
              <div className="num" style={{ fontSize: 20, fontWeight: 600 }}>{px ? fmt(px, digits) : '—'}</div>
              <div>{px ? <Pct value={chg} /> : null}</div>
              <div className="spacer" />
              <Seg value={tf} options={[{ id: '1m', label: '1 分' }, { id: '15m', label: '15 分' }, { id: '1h', label: '1 小时' }, { id: '4h', label: '4 小时' }, { id: '1d', label: '1 天' }]} onChange={(next) => { setTf(next); void loadChartCandles(symbol, next); }} />
              <div className="seg">
                <button className="on">MA20</button>
                <button className="on">MA60</button>
                <button className={vol ? 'on' : ''} onClick={() => setVol((v) => !v)}>成交量</button>
              </div>
            </div>
            <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
              <CandleChart
                candles={candles}
                resetKey={`${symbol}-${tf}`}
                interactive
                vol={vol}
                hlines={hlines}
                marks={marks}
                lastLine={px || null}
              />
              <div style={{ position: 'absolute', left: 12, top: 10, display: 'flex', gap: 12, fontSize: 11.5 }} className="num">
                <span style={{ color: 'var(--acc)' }}>MA20</span>
                <span style={{ color: 'var(--acc2)' }}>MA60</span>
                <span className="dim">{view.name} · 滚轮缩放，拖动平移，双击复位</span>
              </div>
              {candles.length === 0 ? <div className="empty" style={{ position: 'absolute', left: 16, top: 36 }}>{tf === '15m' || tf === '1m' ? `正在向币安公开行情请求 ${tf === '1m' ? '1 分钟' : '15 分钟'} K 线。` : '这个周期还没有 K 线。'}</div> : null}
            </div>
          </div>
          <div className="card" style={{ overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            <div className="tabs">
              {([['pos', `持仓 ${app.account.positions.length}`], ['open', `当前委托 ${app.account.orders.filter((o) => o.status === 'open').length}`], ['hist', '历史成交'], ['sig', '信号记录']] as const).map(([id, label]) => (
                <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
              ))}
            </div>
            <div className="tablewrap">
              {tab === 'pos' ? (
                <table>
                  <thead><tr><th>合约</th><th>方向</th><th>数量</th><th>开仓价</th><th>标记价</th><th>止损 / 止盈</th><th>保证金</th><th>浮盈亏</th><th>操作</th></tr></thead>
                  <tbody>
                    {app.account.positions.length === 0 ? <tr><td colSpan={9} className="empty">模拟账户还没有持仓。</td></tr> : app.account.positions.map((p) => (
                      <tr key={p.id} className={p.symbol === symbol ? 'sel' : ''} onClick={() => setChartSymbol(p.symbol)}>
                        <td><Sym symbol={p.symbol} /></td>
                        <td><span className={`side-tag ${p.side === 'long' ? 'long' : 'short'}`}>{p.side === 'long' ? '多' : '空'}</span> {p.leverage}x</td>
                        <td className="num">{p.qty}</td>
                        <td className="num">{fmt(p.entry, 2)}</td>
                        <td className="num">{fmt(lastPrice(p.symbol), 2)}</td>
                        <td className="num">{fmt(p.stop, 2)} / {fmt(p.target, 2)}</td>
                        <td className="num">{fmt(p.margin, 2)}</td>
                        <td className={`num ${positionUpnl(p.symbol, p.id) >= 0 ? 'up' : 'down'}`}>{positionUpnl(p.symbol, p.id) >= 0 ? '+' : '−'}{fmt(Math.abs(positionUpnl(p.symbol, p.id)), 2)}</td>
                        <td><button className="chip" onClick={(e) => { e.stopPropagation(); closeSymbol(p.symbol, '手动平仓', p.id); }}>平仓</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              {tab === 'open' ? (
                <table>
                  <thead><tr><th>合约</th><th>类型</th><th>方向</th><th>价格</th><th>数量</th><th>状态</th></tr></thead>
                  <tbody>
                    {app.account.orders.filter((o) => o.status === 'open').map((o) => (
                      <tr key={o.id}><td>{o.symbol}</td><td>{o.type}</td><td>{o.side === 'long' ? '多' : '空'}</td><td className="num">{o.price ?? '—'}</td><td>{o.qty}</td><td>{o.reason}</td></tr>
                    ))}
                    {app.account.orders.every((o) => o.status !== 'open') ? <tr><td colSpan={6} className="empty">没有未成交的模拟委托。</td></tr> : null}
                  </tbody>
                </table>
              ) : null}
              {tab === 'hist' ? (
                <table>
                  <thead><tr><th>时间</th><th>合约</th><th>动作</th><th>状态</th><th>成交价</th><th>说明</th></tr></thead>
                  <tbody>
                    {app.account.orders.slice(0, 12).map((o) => (
                      <tr key={o.id}>
                        <td className="mut num">{new Date(o.createdAt).toLocaleTimeString('zh-CN', { hour12: false })}</td>
                        <td>{o.symbol}</td>
                        <td>{o.action === 'open' ? (o.side === 'long' ? '开多' : '开空') : '平仓'}</td>
                        <td>{o.status}</td>
                        <td className="num">{o.fillPrice ?? '—'}</td>
                        <td className="mut">{o.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              {tab === 'sig' ? (
                <div className="empty">策略信号记在交易台的实时日志里。这里只在新 K 线收盘、并且策略处于「运行」时才会开模拟仓，不会补历史信号。</div>
              ) : null}
            </div>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateRows: 'auto minmax(0,1fr)', gap: 12, minHeight: 0 }}>
          <div className="card" style={{ overflow: 'hidden' }}>
            <div className="pad" style={{ paddingBottom: 6, display: 'flex' }}><h3 style={{ flex: 1 }}>盘口</h3><span className="dim" style={{ fontSize: 11.5 }}>价格 / 数量 / 累计</span></div>
            {asks.length === 0 ? <div className="empty">盘口暂无。快照不含深度，连上币安公开行情后显示买一卖一。</div> : (
              <>
                {asks.map((lv, i) => (
                  <div key={`a${lv.price}`} className="bookrow num">
                    <i style={{ width: `${Math.min(100, (askCum[i] / (askCum[askCum.length - 1] || 1)) * 100)}%`, background: 'var(--askbar)' }} />
                    <span className="down" style={{ position: 'relative' }}>{fmt(lv.price, digits)}</span>
                    <span style={{ textAlign: 'right', position: 'relative' }}>{lv.qty.toFixed(spec.quantityPrecision)}</span>
                    <span style={{ textAlign: 'right', position: 'relative' }} className="mut">{askCum[i].toFixed(spec.quantityPrecision)}</span>
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 14px', borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)', margin: '3px 0' }} className="num">
                  <b style={{ fontSize: 15 }} className={chg >= 0 ? 'up' : 'down'}>{px ? fmt(px, digits) : '—'}</b>
                  <span className="dim" style={{ fontSize: 11.5 }}>{spread == null ? '' : `点差 ${spread.toFixed(digits)} · ${px ? ((spread / px) * 100).toFixed(3) : ''}%`}</span>
                </div>
                {bids.map((lv, i) => (
                  <div key={`b${lv.price}`} className="bookrow num">
                    <i style={{ width: `${Math.min(100, (bidCum[i] / (bidCum[bidCum.length - 1] || 1)) * 100)}%`, background: 'var(--bidbar)' }} />
                    <span className="up" style={{ position: 'relative' }}>{fmt(lv.price, digits)}</span>
                    <span style={{ textAlign: 'right', position: 'relative' }}>{lv.qty.toFixed(spec.quantityPrecision)}</span>
                    <span style={{ textAlign: 'right', position: 'relative' }} className="mut">{bidCum[i].toFixed(spec.quantityPrecision)}</span>
                  </div>
                ))}
              </>
            )}
          </div>
          <div className="card pad" style={{ overflow: 'auto' }}>
            <h3>下单 <span className="r">模拟盘</span></h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 10 }}>
              <button className={`sidebtn long ${side === 'long' ? 'on' : ''}`} onClick={() => setSide('long')}>开多</button>
              <button className={`sidebtn short ${side === 'short' ? 'on' : ''}`} onClick={() => setSide('short')}>开空</button>
            </div>
            <div className="seg" style={{ marginTop: 10, display: 'flex' }}>
              {([['limit', '限价'], ['market', '市价'], ['stop', '计划委托']] as const).map(([id, label]) => (
                <button key={id} className={type === id ? 'on' : ''} style={{ flex: 1 }} onClick={() => setType(id)}>{label}</button>
              ))}
            </div>
            <div style={{ marginTop: 10 }}>
              <div className="lbl">{type === 'stop' ? '触发价' : '价格'}</div>
              <div className="field num"><input value={price} onChange={(e) => setPrice(e.target.value)} /><span className="dim">USDT</span></div>
            </div>
            <div style={{ marginTop: 8 }}>
              <div className="lbl">数量{autoQty ? '（按权益的 0.5% 计划亏损）' : ''}</div>
              <div className="field num">
                <input value={qty} onChange={(e) => { setAutoQty(false); setQty(e.target.value); }} />
                <button className="chip" onClick={() => setAutoQty(true)}>自动</button>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 }}>
              <div><div className="lbl">止损</div><div className="field num down"><input value={stop} onChange={(e) => setStop(e.target.value)} /></div></div>
              <div><div className="lbl">止盈</div><div className="field num up"><input value={target} onChange={(e) => setTarget(e.target.value)} /></div></div>
            </div>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, fontSize: 12, color: 'var(--t2)' }}>
              <input type="checkbox" checked={fok} onChange={(e) => setFok(e.target.checked)} /> 限价 FOK，未全成就取消
            </label>
            <div style={{ marginTop: 10, borderTop: '1px dashed var(--line2)', paddingTop: 9, display: 'grid', gap: 5 }} className="num">
              <div className="kv"><span className="mut">名义价值</span><span>{fmt(quote.notional, 2)} USDT</span></div>
              <div className="kv"><span className="mut">预计手续费（{quote.maker ? '挂单 0.02%' : `吃单 ${app.settings.takerFeeBps} bp`}）</span><span>{fmt(quote.fee, 2)} USDT</span></div>
              <div className="kv"><span className="mut">止损距离 → 杠杆</span><span>{(quote.stopDistance * 100).toFixed(2)}% → {quote.leverage}x 全仓模拟</span></div>
              <div className="kv"><span className="mut">计划损失</span><span>{quote.plannedLoss.toFixed(2)} U <span className="dim">/ 权益的 0.5%</span></span></div>
            </div>
            <div style={{ marginTop: 9, display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: 12, color: quote.decision.ok ? 'var(--ok)' : 'var(--warn)' }}>
              <span className={`check ${quote.decision.ok ? 'ok' : 'warn'}`}>{quote.decision.ok ? '✓' : '!'}</span>
              <span>{quote.decision.ok ? '风控检查通过' : quote.decision.reasons[0]}</span>
            </div>
            {pos ? <div className="dim" style={{ marginTop: 6, fontSize: 12 }}>这个合约已有{pos.side === 'long' ? '多' : '空'}仓。浮亏不加仓；止盈后不立刻反手。</div> : null}
            <button
              className={`go ${quote.decision.ok ? side : 'bad'}`}
              onClick={() => placeOrder({ ...draft, qty: quote.qty, autoQty: false })}
            >
              {quote.decision.ok ? `确认${side === 'long' ? '开多' : '开空'} · 模拟盘` : '记录这次拦截'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

function barMs(tf: Timeframe) {
  return tf === '1m' ? 60_000 : tf === '15m' ? 900_000 : tf === '1h' ? 3_600_000 : tf === '4h' ? 14_400_000 : 86_400_000;
}
function cum(qtys: number[]) {
  let s = 0;
  return qtys.map((q) => (s += q));
}
