import { useState } from 'react';
import { Grid, type Result } from '../suite/grid';
import { localTime } from '../suite/account';
import { desktop } from '../engine/market';
export type Status = {
  dir: string;
  auto: boolean;
  hour: number;
  cursor: number;
  notice: string;
  busy: boolean;
  last?: string;
};
type Report = { first: number; last: number; rows: number; samples: number; omitted: number; counts: number[] };
const parse = (s: string) => Date.parse(s + '+08:00');
const stamp = (t: number) => localTime(t).slice(0, 19).replace(' ', 'T');
export default function Transfer({ data, active }: { data: Status; active: boolean }) {
  const [mode, setMode] = useState('24'),
    [from, A] = useState(''),
    [to, B] = useState(''),
    [raw, R] = useState(true),
    [err, E] = useState(''),
    [loading, L] = useState(false),
    [meta, M] = useState<Report>(),
    [end, U] = useState(''),
    [result, G] = useState<Result>(),
    [progress, P] = useState(0);
  const ipc = (action: string, x = {}) => desktop()!.lab!({ action: 'pack:' + action, ...x });
  async function perform(action: string, x = {}) {
    E('');
    L(true);
    try {
      if (action === 'import') {
        const m = await ipc(action);
        if (m) {
          M(m);
          U(m.last ? stamp(m.last + 1000) : '');
          G(undefined);
          P(0);
        }
      } else if (action === 'read') {
        const finish = parse(end);
        if (!Number.isSafeInteger(finish) || !meta || finish <= meta.first || finish > meta.last + 600000)
          throw Error('请选择覆盖包内行情的结束时间');
        const grid = new Grid(5, 2);
        G(undefined);
        P(0);
        let n = 0;
        for (;;) {
          const r = await ipc('read', n ? {} : { end: finish });
          if (r.done) break;
          for (const row of r.value) grid.push(row);
          n += r.value.length;
          P(n);
        }
        G(grid.finish(finish - 600000));
      } else await ipc(action, x);
    } catch (e) {
      E(String(e));
    } finally {
      L(false);
    }
  }
  const disabled = loading || data.busy;
  return (
    <div className="card panel">
      <div className="suitebody">
        <h3>
          研究数据包　<small>仅本机读写 · 不自动上传</small>
        </h3>
        <p>
          目录　{data.dir}　{active ? '导出截至已落盘的记录' : '导出需要启动采集，离线导入可直接使用'}
        </p>
        <div className="tools">
          <select value={mode} onChange={(e) => setMode(e.target.value)}>
            {[1, 6, 24, 168].map((h) => (
              <option key={h} value={h}>
                {h === 168 ? '最近 7 天' : '最近 ' + h + ' 小时'}
              </option>
            ))}
            <option value="custom">自定义北京时间</option>
            <option value="increment">增量 · 含行情</option>
          </select>
          {mode === 'custom' && (
            <>
              <input type="datetime-local" value={from} onChange={(e) => A(e.target.value)} />至
              <input type="datetime-local" value={to} onChange={(e) => B(e.target.value)} />
            </>
          )}
          {mode !== 'increment' && (
            <span>
              <input id="packraw" type="checkbox" checked={raw} onChange={(e) => R(e.target.checked)} /> 含原始行情
            </span>
          )}
          <button
            className="btn pri"
            disabled={!active || disabled}
            onClick={() =>
              perform('export', {
                mode,
                start: mode === 'custom' ? parse(from) : Date.now() - Number(mode) * 3600000,
                end: mode === 'custom' ? parse(to) : Date.now(),
                raw,
              })
            }
          >
            一键导出 ZIP
          </button>
          {data.busy && (
            <button className="btn" onClick={() => perform('cancel')}>
              取消导出
            </button>
          )}
          <button className="btn" disabled={disabled} onClick={() => perform('dir')}>
            选择目录
          </button>
          <button className="btn" onClick={() => perform('open')}>
            打开导出目录
          </button>
        </div>
        <div className="tools">
          每日增量 · 北京时间
          <select
            value={data.hour}
            disabled={disabled}
            onChange={(e) => perform('auto', { hour: Number(e.target.value), on: data.auto })}
          >
            {Array.from({ length: 24 }, (_, i) => (
              <option value={i} key={i}>
                {String(i).padStart(2, '0')}:00
              </option>
            ))}
          </select>
          <button
            disabled={disabled}
            className="btn"
            onClick={() => perform('auto', { hour: data.hour, on: !data.auto })}
          >
            {data.auto ? '关闭每日打包' : '开启每日打包'}
          </button>
          {data.cursor ? '下次从 ' + localTime(data.cursor) + ' 开始' : '首次增量包含全部已入库记录'}
        </div>
        <p>
          需持续运行采集，错过时间会补打包。首次开启可能立即执行。请定期转移 ZIP
          并检查可用空间。普通导出不会改变增量起点。
        </p>
        <div className="notice">
          {err || data.notice || '尚未执行'}
          {loading ? '　处理中…' : ''}
        </div>
        <p>上次成功　{data.last || '—'}</p>
        <h3>本地导入与校验</h3>
        <div className="tools">
          <button className="btn" disabled={disabled} onClick={() => perform('import')}>
            选择 ZIP 并校验
          </button>
          {meta && (
            <span>
              SHA-256 通过 · {meta.rows} 条行情 · {meta.samples} 次监控 · 跳过 {meta.omitted} 条
            </span>
          )}
        </div>
        {meta && (
          <p>权益、信号、成交、未成交、实验、市场、延迟、风控、资金费各表行数　{meta.counts.join(' / ')}</p>
        )}
        {meta && meta.rows > 0 && (
          <>
            <p>
              {localTime(meta.first)} 至 {localTime(meta.last)}　独立重放截止前 10
              分钟。仅使用包内可用的新版五档，窗口可能不完整。模拟吃单 5 bp、挂单 2 bp、额外滑点 2
              bp，未计资金费，不写入当前账户。
            </p>
            <div className="tools">
              截止时间（北京）
              <input type="datetime-local" step="1" value={end} onChange={(e) => U(e.target.value)} />
              <button className="btn" disabled={disabled} onClick={() => perform('read')}>
                离线重放
              </button>
              已读取 {progress} 条
            </div>
            {result && (
              <>
                <p>
                  已处理 {result.count} 条五档快照，缺规格或未校时跳过 {result.skipped} 条
                </p>
                <table>
                  <thead>
                    <tr>
                      {'策略 合约 强度 延迟ms 成本倍数 完成退出 平均净bp 未退出'.split(' ').map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.results.map((r, i) => (
                      <tr key={i}>
                        {[r.id, r.symbol, r.strength, r.latency, r.cost, r.n, r.bp?.toFixed(3) ?? '—', r.open].map(
                          (v, k) => (
                            <td key={k}>{v}</td>
                          ),
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
