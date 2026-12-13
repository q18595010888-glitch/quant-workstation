import { useEffect, useMemo, useState } from 'react';
import { bj, fmt, fmtSigned } from '../engine/format';
import { reviewActionLabel, type ReviewAction } from '../engine/review';
import { strategyById } from '../engine/strategies';
import { allReviewTrades, candlesOf, openReview, reviewTrade, saveNote, tradeKey } from '../state/store';
import { CandleChart, type Mark } from './charts';
import { useApp } from './ui';

export function Review() {
  const app = useApp();
  const trade = reviewTrade();
  const rows = allReviewTrades();
  const index = trade ? rows.findIndex((t) => tradeKey(t) === tradeKey(trade)) : -1;
  const [cursor, setCursor] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const note = trade ? app.notes[tradeKey(trade)] : undefined;
  const [text, setText] = useState(note?.text || '');
  const [tags, setTags] = useState<string[]>(note?.tags || ['按规则']);

  useEffect(() => {
    setText(note?.text || '');
    setTags(note?.tags || []);
    setPlaying(false);
    setCursor(null);
  }, [trade?.id]);

  const candles = trade ? candlesOf(trade.symbol, '4h') : [];
  const windowed = useMemo(() => {
    if (!trade) return { slice: [] as typeof candles, offset: 0, entry: -1, exit: -1 };
    const entry = candles.findIndex((c) => Math.abs(c.t - trade.openedAt) < 14_400_000 || (c.t <= trade.openedAt && trade.openedAt < c.t + 14_400_000));
    const exit = candles.findIndex((c) => c.t <= trade.closedAt && trade.closedAt < c.t + 14_400_000);
    const a = Math.max(0, (entry >= 0 ? entry : candles.length - 40) - 24);
    const b = Math.min(candles.length, (exit >= 0 ? exit : a + 48) + 12);
    return { slice: candles.slice(a, b), offset: a, entry, exit };
  }, [trade, candles]);

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setCursor((c) => {
        const max = windowed.slice.length;
        const next = (c ?? 8) + 1;
        if (next >= max) {
          setPlaying(false);
          return max;
        }
        return next;
      });
    }, speed === 4 ? 120 : 420);
    return () => window.clearInterval(id);
  }, [playing, speed, windowed.slice.length]);

  const shown = cursor == null ? windowed.slice : windowed.slice.slice(0, Math.max(8, cursor));
  const marks: Mark[] = [];
  if (trade && windowed.entry >= windowed.offset) {
    marks.push({
      index: windowed.entry - windowed.offset,
      kind: trade.side === 'long' ? 'buy' : 'short',
      t: `${trade.side === 'long' ? '开多' : '开空'} ${bj(trade.openedAt).short}`,
    });
  }
  if (trade && windowed.exit >= windowed.offset) {
    marks.push({
      index: windowed.exit - windowed.offset,
      kind: trade.side === 'long' ? 'sell' : 'cover',
      t: `${trade.side === 'long' ? '平多' : '平空'} ${bj(trade.closedAt).short}`,
    });
  }

  if (!trade) {
    return (
      <section className="screen">
        <div className="pagehead"><div><h2>复盘</h2><p>自动复盘按周运行。单笔回放要等模拟盘平仓，或在策略实验室点开一笔回测。</p></div></div>
        <AutoReview />
        <div className="card empty">还没有可以打开的单笔交易。</div>
      </section>
    );
  }

  const hours = Math.max(1, Math.round((trade.closedAt - trade.openedAt) / 3_600_000));
  const r = trade.plannedLoss > 0 ? trade.pnl / trade.plannedLoss : 0;
  const steps = [
    [bj(trade.signalAt).short, 'K 线收盘', '信号在这根收盘确认'],
    [bj(trade.signalAt).short, '信号确认', trade.reasons[0] || '规则成立'],
    [bj(trade.signalAt).short, '风控检查', `计划损失 ${trade.plannedLoss.toFixed(1)} U，已通过`],
    [bj(trade.openedAt).short, trade.source === 'paper' ? '模拟成交' : '回测成交', `下一根开盘 ${fmt(trade.entry, 2)}`],
    [bj(trade.closedAt).short, '平仓', `${trade.exitReason} ${fmt(trade.exit, 2)}`],
  ];

  return (
    <section className="screen">
      <div className="pagehead">
        <div>
          <h2>复盘</h2>
          <p>{trade.symbol} · 4 小时 · {trade.strategyId} · 信号 {bj(trade.signalAt).short}{trade.example ? ' · 示例' : ''}</p>
        </div>
        <div style={{ flex: 1 }} />
        <button className="btn" onClick={() => index > 0 && openReview(tradeKey(rows[index - 1]))}>‹ 上一笔</button>
        <button className="btn" onClick={() => index >= 0 && index < rows.length - 1 && openReview(tradeKey(rows[index + 1]))}>下一笔 ›</button>
        <div className="seg">
          <button onClick={() => { setCursor(8); setPlaying(false); }}>◀◀</button>
          <button className={playing ? 'on' : ''} onClick={() => setPlaying((v) => !v)}>{playing ? '暂停' : '▶ 回放'}</button>
          <button onClick={() => { setCursor(null); setPlaying(false); }}>▶▶</button>
          <button className={speed === 1 ? 'on' : ''} onClick={() => setSpeed(1)}>1x</button>
          <button className={speed === 4 ? 'on' : ''} onClick={() => setSpeed(4)}>4x</button>
        </div>
      </div>
      <AutoReview />
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 380px', gap: 12, flex: 1, minHeight: 0 }}>
        <div style={{ display: 'grid', gridTemplateRows: 'minmax(0,1fr) 210px', gap: 12, minHeight: 0 }}>
          <div className="card" style={{ position: 'relative', overflow: 'hidden' }}>
            <CandleChart
              candles={shown}
              resetKey={trade.id + String(shown.length)}
              vol
              lastLine={null}
              hlines={[
                { p: trade.entry, c: '#d9b26f' },
                { p: trade.stop, c: trade.stop >= trade.entry ? '#f0525d' : '#2bb58a' },
                { p: trade.exit, c: trade.exit >= trade.entry ? '#f0525d' : '#2bb58a' },
              ]}
              marks={marks.filter((m) => m.index < shown.length)}
            />
            <div style={{ position: 'absolute', left: 14, top: 12, display: 'flex', gap: 8 }}>
              {trade.example ? <span className="pill a">示例交易</span> : <span className="pill a">{trade.source === 'paper' ? '模拟盘' : '回测'}</span>}
              <span className="pill n">已平仓</span>
            </div>
          </div>
          <div className="card pad" style={{ overflow: 'hidden' }}>
            <h3>这笔交易的时间线 <span className="r">源事件 → 决策 → 风控 → 成交</span></h3>
            <div className="timeline">
              {steps.map((s, i) => (
                <div key={s[1]} style={{ textAlign: 'center', position: 'relative' }}>
                  <div className={i === steps.length - 1 ? 'dotstep end' : 'dotstep'} />
                  <div className="num dim" style={{ fontSize: 11.5, marginTop: 9 }}>{s[0]}</div>
                  <div style={{ fontWeight: 600, marginTop: 3, fontSize: 12.5 }}>{s[1]}</div>
                  <div className="mut" style={{ fontSize: 11.5, marginTop: 3, lineHeight: 1.45 }}>{s[2]}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateRows: 'auto auto minmax(0,1fr)', gap: 12, minHeight: 0 }}>
          <div className="card pad">
            <h3>结果</h3>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 8 }}>
              <div className={`big num ${trade.pnl >= 0 ? 'up' : 'down'}`}>{fmtSigned(trade.pnl, 2)}<small> U</small></div>
              <span className={`pill ${r >= 0 ? 'up' : 'down'}`}>{fmtSigned(r, 2)} R</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 14px', marginTop: 12, fontSize: 12.5 }} className="num">
              <div><div className="lbl">开仓价</div>{fmt(trade.entry, 2)}</div>
              <div><div className="lbl">平仓价</div>{fmt(trade.exit, 2)}</div>
              <div><div className="lbl">手续费</div>{fmt(trade.fee, 2)}</div>
              <div><div className="lbl">资金费</div>{fmtSigned(trade.funding, 2)}</div>
              <div><div className="lbl">滑点</div>{fmt(trade.slippage, 2)}</div>
              <div><div className="lbl">持仓时长</div>{hours} 小时</div>
            </div>
          </div>
          <div className="card pad">
            <h3>入场依据</h3>
            <div style={{ marginTop: 8, display: 'grid', gap: 7, fontSize: 12.5 }}>
              {trade.reasons.map((r0) => (
                <div key={r0} style={{ display: 'flex', gap: 8, alignItems: 'center' }}><span style={{ color: 'var(--ok)' }}>✓</span><span className="mut">{r0}</span></div>
              ))}
              {trade.reasons.length === 0 ? <div className="dim">这笔没有留下入场理由。</div> : null}
            </div>
          </div>
          <div className="card pad" style={{ overflow: 'auto' }}>
            <h3>复盘笔记</h3>
            <textarea
              className="noteedit"
              value={text}
              placeholder="出场是否按规则？想检验的假设写在这里，不要直接改策略。"
              onChange={(e) => setText(e.target.value)}
              onBlur={() => saveNote(tradeKey(trade), { text, tags })}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
              {['按规则', '出场偏早？', '成本吃掉利润'].map((tag) => (
                <button key={tag} className={`chip ${tags.includes(tag) ? 'on' : ''}`} onClick={() => {
                  const next = tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag];
                  setTags(next);
                  saveNote(tradeKey(trade), { text, tags: next });
                }}>{tag}</button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function AutoReview() {
  const app = useApp();
  const review = app.review;
  const when = review.at ? `${bj(review.at).short} 已跑` : '还没跑';
  const next = review.nextAt ? `下次 ${bj(review.nextAt).short}` : 'K 线到位后会自己开始';
  return (
    <div className="card" style={{ flex: 'none', maxHeight: 320, overflow: 'auto' }}>
      <div className="pad" style={{ paddingBottom: 8 }}>
        <h3>
          自动复盘
          <span className="r">{when} · {next}</span>
        </h3>
        <p className="dim" style={{ marginTop: 6, fontSize: 12, lineHeight: 1.5 }}>
          每周自己跑，不用确认。近期一段用来观察，更早一段用来核对。参数只在预定的小范围里改，对照段扣费后变差就不换。数字来自这次回测，不是本机成交，也不是实盘业绩。
        </p>
      </div>
      <div className="tablewrap">
        <table>
          <thead><tr><th>策略</th><th>结果</th><th>原因</th></tr></thead>
          <tbody>
            {review.items.length === 0 ? (
              <tr><td colSpan={3} className="empty">评估还没开始。有足够的公开 K 线之后会自动写入这里；数据不够时会写明在等数据，不会编造成绩。</td></tr>
            ) : review.items.map((item) => (
              <tr key={item.strategyId}>
                <td>{strategyById(item.strategyId)?.name || item.strategyId}</td>
                <td><span className={reviewPill(item.action)}>{reviewActionLabel(item.action)}</span></td>
                <td className="mut">{item.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function reviewPill(action: ReviewAction): string {
  return action === 'keep' || action === 'change' ? 'pill a' : 'pill n';
}
