import { useState, useEffect } from 'react';
import { desktop } from '../engine/market';
import { ledgerStats } from '../engine/paper';
import { age, basis, coins, venues, type Quote, type Row, type Flow } from '../research/core';
import type { PaperAccount } from '../engine/types';
import './research.css';

type Trial = Pick<PaperAccount, 'positions' | 'wallet' | 'trades'> & { run: boolean; note: string };
import { AnalysisPanel } from './AnalysisPanel';
import type { Analysis } from '../research/analysis';
import { HealthPanel } from './HealthPanel';
import type { Health } from '../research/sources';
type Data = {
  health: Health;
  analysis: Analysis;
  now: number;
  first: number;
  last: number;
  started: number;
  rows: number;
  raw: number;
  bytes: number;
  free: number;
  persisted: number;
  dropped: number;
  paused: boolean;
  ranked: boolean;
  fault: string;
  funding: string;
  calibrated: boolean;
  quotes: Quote[];
  status: Record<string, string>;
  trials: Trial[];
  universe: string[];
  flow: (ReturnType<Flow['stats']> & { symbol: string })[];
};
type Info = {
  dir: string;
  active: boolean;
  ready: boolean;
  resume: boolean;
  startup: boolean;
  problem: string;
  data?: Data;
};
const fmt = (n?: number, d = 2) =>
  n == null || !Number.isFinite(n) ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: d });
const time = (t: number) => (t ? new Date(t).toLocaleTimeString('zh-CN', { hour12: false }) : '—');
const labels = [
  '价差雷达',
  '订单流',
  '策略对照',
  '存储与回放',
  '延迟与领先',
  '五档深度',
  '研究排行榜',
  '连接诊断',
];
const lab = desktop()?.lab;
export function Research() {
  const [info, set] = useState<Info>(),
    [tab, select] = useState(0),
    [msg, say] = useState('');
  const [symbol, pick] = useState('BTCUSDT'),
    [start, date] = useState(''),
    [rows, load] = useState<Row[]>([]);
  const [index, seek] = useState(0),
    [playing, play] = useState(false);
  async function command(action: string, args: Record<string, unknown> = {}) {
    if (!lab) return;
    try {
      const result = await lab({ action, ...args });
      if (action === 'replay') {
        load(result.replay ?? []);
        seek(0);
        play(false);
        say(result.error || (result.replay?.length ? '' : '该时段无已保存记录'));
      } else {
        set(result);
        if (action !== 'state') say('');
      }
    } catch (e) {
      say(String(e));
    }
  }
  useEffect(() => {
    void command('state');
    const id = setInterval(() => void command('state'), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => seek((i) => Math.min(i + 1, rows.length - 1)), 100);
    return () => clearInterval(timer);
  }, [playing, rows]);
  useEffect(() => {
    if (index >= rows.length - 1) play(false);
  }, [index, rows]);
  const d = info?.data,
    current = rows[index];
  const quotes = d?.quotes ?? [],
    quote = (s: string, v: number) => quotes.find((q) => q.symbol === s && q.venue === v);
  const online = Object.values(d?.status ?? {}).filter((s) => s === '在线').length;
  return (
    <section className="screen research">
      <div className="pagehead">
        <div>
          <h2>研究中心</h2>
          <p>本机独立采集 · 公开行情 · 仅模拟</p>
        </div>
        <div style={{ flex: 1 }} />
        <button className="btn" disabled={!lab || info?.active} onClick={() => command('folder')}>
          选择数据目录
        </button>
        <button className="btn" onClick={() => command('tray')}>
          转到托盘
        </button>
        <button
          className="btn pri"
          data-collector
          disabled={!info}
          onClick={() => command(info?.active ? 'stop' : 'start')}
        >
          {info?.active ? '停止采集' : '启动采集'}
        </button>
      </div>
      <div className="dim path">
        {!lab ? '请使用 Windows 桌面版' : info?.dir}　
        {info?.active ? '停止采集会冻结对照账户，重新启动后默认观察。' : '更换目录将打开独立数据库，原记录保留。'}
      </div>
      {(msg || info?.problem || d?.fault) && (
        <div style={{ color: 'var(--warn)' }}>{msg || info?.problem || d?.fault}</div>
      )}
      <div className="research-stats">
        {[
          ['行情通道', info?.active ? online + ' / 6' : '未启动', d?.calibrated ? '多源已校时' : '等待校时'],
          ['累计记录', fmt(d?.rows, 0), '本次写入 ' + fmt(d?.persisted, 0)],
          ['压缩行情', fmt((d?.bytes ?? 0) / 1048576) + ' MB', '容量保护 5 GB'],
          ['磁盘可用', d ? fmt(d.free / 1073741824, 1) + ' GB' : '—', '低于 1 GB 暂停'],
        ].map(([k, v, m]) => (
          <div key={k} className="card pad">
            <small>{k}</small>
            <strong>{v}</strong>
            <small>{m}</small>
          </div>
        ))}
      </div>
      <div className="card research-body">
        {d && (
          <div style={{ padding: '7px 16px', color: d.health.gate ? 'var(--warn)' : 'var(--t2)', fontSize: 12 }}>
            研究中心 · {d.health.gate ? '暂停新仓 · ' + d.health.gate : '数据就绪，按策略开关运行'}　|　
            {d.health.reference || '未校时，仅记录原始行情'}　|　合约与排名 · {d.health.catalog}
          </div>
        )}
        <div className="tabs">
          {labels.map((l, i) => (
            <button key={l} className={tab === i ? 'on' : ''} onClick={() => select(i)}>
              {l}
            </button>
          ))}
        </div>
        <div className="tablewrap">
          {!d && tab !== 3 ? (
            <div className="empty">
              {info?.active ? '正在打开本地数据库…' : '先选择数据目录，再启动采集。原交易台不受影响。'}
            </div>
          ) : null}
          {d && tab === 7 && <HealthPanel value={d.health} refresh={() => command('diagnose')} />}
          {d && tab >= 4 && tab <= 6 && (
            <AnalysisPanel
              tab={tab}
              data={d.analysis}
              quotes={d.quotes}
              now={d.now}
              flow={d.flow}
              run={(end) => command('analyze', { end })}
            />
          )}
          {d && tab === 0 && (
            <>
              <div className="sources">
                {Object.entries(d.status).map(([k, v]) => (
                  <span key={k} style={{ color: v === '在线' ? 'var(--ok)' : 'var(--warn)' }}>
                    {k} · {v}
                  </span>
                ))}
              </div>
              <table>
                <thead>
                  <tr>
                    <th>标的</th>
                    <th>来源</th>
                    <th>买一</th>
                    <th>卖一</th>
                    <th>报价年龄</th>
                    <th>买永续 bp</th>
                    <th>卖永续 bp</th>
                  </tr>
                </thead>
                <tbody>
                  {coins.flatMap((s) =>
                    venues.map((venue, v) => {
                      const q = quote(s, v),
                        b =
                          d.calibrated && q?.calibrated && quote(s, 0)?.calibrated
                            ? basis(quote(s, 0), q, d.now)
                            : null;
                      return (
                        <tr key={s + venue}>
                          <td>{s.slice(0, 3)}</td>
                          <td>{venue}</td>
                          <td>{fmt(q?.bid, 4)}</td>
                          <td>{fmt(q?.ask, 4)}</td>
                          <td>
                            {d.calibrated && q?.calibrated
                              ? fmt(age(q, d.now), 0) + ' ms' + (!q.event ? ' *' : '')
                              : '—'}
                          </td>
                          <td>{v ? fmt(b?.buy) : '基准'}</td>
                          <td>{v ? fmt(b?.sell) : '基准'}</td>
                        </tr>
                      );
                    }),
                  )}
                </tbody>
              </table>
              <p>
                按相对方买卖价计算毛价差，未扣费用和滑点，不触发开仓。超过 3 秒或时间错位超过 1 秒不计算。*
                仅有接收时间。美元报价仅供参考。
              </p>
            </>
          )}
          {d && tab === 1 && (
            <>
              <p>
                币安永续 · 最近 60 秒主动成交额（USDT） · CVD 为本次采集累计净主动买入数量 ·{' '}
                {d.ranked ? '美股排名已更新' : '等待美股排名'}
              </p>
              <table>
                <thead>
                  <tr>
                    {[
                      '合约',
                      '聚合成交',
                      '主动买入',
                      '主动卖出',
                      '主动买占比',
                      '最大单组',
                      'CVD',
                      '最近成交',
                      '缺口次数',
                    ].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {d.flow.map((f) => (
                    <tr key={f.symbol}>
                      <td>{f.symbol}</td>
                      <td>{f.count}</td>
                      <td>{fmt(f.buy, 0)}</td>
                      <td>{fmt(f.sell, 0)}</td>
                      <td>
                        {f.count ? (
                          <div className="bar">
                            <i style={{ width: (100 * f.buy) / (f.buy + f.sell) + '%' }} />
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>{fmt(f.largest, 0)}</td>
                      <td className={f.cvd >= 0 ? 'up' : 'down'}>{fmt(f.cvd, 4)}</td>
                      <td>{time(f.last)}</td>
                      <td>{f.gaps}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {d && tab === 2 && (
            <>
              <p>
                两个独立模拟账户各以 10,000 USDT 起步。沿用交易台费率和杠杆设置。{d.paused ? '全局暂停开仓。' : ''}
                资金费 · {d.funding}。下表统计各自最近 400 笔平仓，回撤按已实现净盈亏计算。
              </p>
              <table>
                <thead>
                  <tr>
                    {[
                      '账户',
                      '可用现金',
                      '持仓',
                      '平仓',
                      '净盈亏',
                      '手续费',
                      '滑点金额',
                      '资金费',
                      '最大回撤',
                      '操作',
                    ].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {d.trials.map((t, i) => {
                    const a = [...ledgerStats(t.trades).values()][0];
                    return (
                      <tr key={i}>
                        <td>{i ? 'B · 回归与订单流' : 'A · 盘口回归'}</td>
                        <td>{fmt(t.wallet)}</td>
                        <td>{t.positions.length}</td>
                        <td>{t.trades.length}</td>
                        <td>{fmt(a?.net)}</td>
                        <td>{fmt(a?.fees)}</td>
                        <td>{fmt(t.trades.reduce((n, r) => n + r.slippage, 0))}</td>
                        <td>{fmt(a?.funding)}</td>
                        <td>{fmt(a?.drawdown)}</td>
                        <td>
                          <button
                            className="chip"
                            data-trial={i}
                            disabled={!t.run && !!d.health.gate}
                            onClick={() => command('trial', { index: i, on: !t.run })}
                          >
                            {t.run ? '暂停新仓' : '启动模拟'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p>
                B 要求近 60 秒主动成交净额与信号同向。两组均等待下一笔盘口，达到止盈、止损或 30
                秒后按新报价退出。独立于原交易台的全平操作。
              </p>
              {d.trials.map((t, i) => (
                <p key={i}>
                  {i ? 'B' : 'A'} · {t.note}　
                  {t.positions
                    .map((p) => p.symbol + ' ' + (p.side === 'long' ? '多' : '空') + ' × ' + p.qty)
                    .join('　')}
                </p>
              ))}
              <table>
                <thead>
                  <tr>
                    {['账户', '合约', '方向', '入场', '退出', '原因', '净盈亏'].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {d.trials.flatMap((t, i) =>
                    t.trades.slice(0, 10).map((r) => (
                      <tr key={i + r.id}>
                        <td>{i ? 'B' : 'A'}</td>
                        <td>{r.symbol}</td>
                        <td>{r.side === 'long' ? '多' : '空'}</td>
                        <td>{r.entry}</td>
                        <td>{r.exit}</td>
                        <td>{r.exitReason}</td>
                        <td>{fmt(r.pnl)}</td>
                      </tr>
                    )),
                  )}
                </tbody>
              </table>
            </>
          )}
          {tab === 3 && (
            <div className="pad">
              <div className="sources">
                <button className="btn" onClick={() => command('open')}>
                  打开目录
                </button>
                <label>
                  <input
                    type="checkbox"
                    checked={!!info?.resume}
                    onChange={(e) => command('resume', { on: e.target.checked })}
                  />{' '}
                  打开软件时采集
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={!!info?.startup}
                    onChange={(e) => command('startup', { on: e.target.checked })}
                  />{' '}
                  Windows 登录时启动
                </label>
              </div>
              <p>
                本次接收行情正文约 {fmt((d?.raw ?? 0) / 1048576)} MB，丢弃 {d?.dropped ?? 0}{' '}
                条。使用托盘可保持后台运行，退出程序会停止采集。
              </p>
              <h3>历史回放 · 每次读取一分钟</h3>
              <div className="sources">
                <input
                  className="field"
                  style={{ width: 165 }}
                  value={symbol}
                  onChange={(e) => pick(e.target.value.toUpperCase())}
                />
                <input
                  className="field"
                  style={{ width: 250 }}
                  type="datetime-local"
                  value={start}
                  onChange={(e) => date(e.target.value)}
                />
                <button
                  className="btn"
                  disabled={!d}
                  onClick={() =>
                    command('replay', { symbol, start: start ? new Date(start).getTime() : Date.now() - 60000 })
                  }
                >
                  {start ? '读取' : '最近一分钟'}
                </button>
                <button
                  className="btn"
                  disabled={!rows.length}
                  onClick={() => {
                    if (index === rows.length - 1) seek(0);
                    play(!playing);
                  }}
                >
                  {playing ? '暂停' : '逐条播放'}
                </button>
                <button
                  className="btn"
                  disabled={!rows.length}
                  onClick={() => {
                    const a = document.createElement('a');
                    a.href = URL.createObjectURL(
                      new Blob([rows.map((r) => JSON.stringify(r)).join('\n')], { type: 'application/x-ndjson' }),
                    );
                    a.download = 'market-' + rows[0].symbol + '-' + rows[0].received + '.jsonl';
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
                  }}
                >
                  导出 JSONL
                </button>
              </div>
              <input
                type="range"
                min="0"
                max={Math.max(0, rows.length - 1)}
                value={index}
                onChange={(e) => seek(+e.target.value)}
                style={{ width: '100%' }}
              />
              {current && (
                <p>
                  {index + 1} / {rows.length}　{current.symbol}　接收 {time(current.received)}　事件{' '}
                  {time(current.event)}　
                  {'bid' in current
                    ? venues[current.venue] + ' · 买 ' + current.bid + ' / 卖 ' + current.ask
                    : (current.buy ? '主动买入 ' : '主动卖出 ') + current.amount + ' × ' + current.price}
                </p>
              )}
              <p>按本地入库时间查询，每秒播放 10 条，不触发模拟。最近入库 {time(d?.last ?? 0)}。</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
