import type { Health } from '../research/sources';
import { useState } from 'react';
export function HealthPanel({ value: h, refresh }: { value: Health; refresh: () => void }) {
  const [until, set] = useState(0);
  const download = () => {
    const a = document.createElement('a');
    const lines = [
      '量化工作台 0.6.0 · 研究中心连接快照',
      new Date().toISOString(),
      '校时来源 ' + (h.reference || '未确认'),
      '合约与排名 ' + h.catalog,
      '研究新仓 ' + (h.gate || '等待策略条件'),
      ...h.probes.map((x) =>
        [x.name, x.state, '往返 ms', x.sample?.rtt ?? '—', '偏移 ms', x.sample?.offset ?? '—'].join(' '),
      ),
      ...h.links.map((x) => [x.id, x.status, '记录', x.count, '重连', x.retry, '距今 ms', x.age ?? '—'].join(' ')),
    ];
    a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/plain;charset=utf-8' }));
    a.download = 'Quant-Health-' + Date.now() + '.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  return (
    <>
      <div className="sources">
        <button
          className="btn"
          disabled={Date.now() < until}
          onClick={() => {
            set(Date.now() + 15000);
            refresh();
          }}
        >
          重新检测
        </button>
        <button className="btn" onClick={download}>
          导出连接报告
        </button>
        校时来源　{h.reference || '等待一致样本'}　合约与排名　{h.catalog}
      </div>
      <table data-probes>
        <thead>
          <tr>
            <th>公开时间接口</th>
            <th>最近检测</th>
            <th>往返 ms</th>
            <th>偏移 ms</th>
            <th>采样时间</th>
          </tr>
        </thead>
        <tbody>
          {h.probes.map((x) => (
            <tr key={x.name}>
              <td>{x.name}</td>
              <td className={x.sample ? 'up' : 'down'}>{x.state}</td>
              <td>{x.sample?.rtt ?? '—'}</td>
              <td>{x.sample?.offset ?? '—'}</td>
              <td>{x.sample ? new Date(x.sample.at).toLocaleTimeString('zh-CN') : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        每约 30 秒检测。至少两家独立来源的偏移相差不超过 250
        ms，且形成唯一多数，才采用中位数。币安现货与永续共一票。校时只影响研究中心。以下为实时推送，收到消息不保证事件时间有效。
      </p>
      <table>
        <thead>
          <tr>
            <th>行情通道</th>
            <th>状态</th>
            <th>收到消息</th>
            <th>距上次消息 ms</th>
            <th>重连次数</th>
          </tr>
        </thead>
        <tbody>
          {h.links.map((x) => (
            <tr key={x.id}>
              <td>{x.id}</td>
              <td>{x.status}</td>
              <td>{x.count}</td>
              <td>{x.age ?? '—'}</td>
              <td>{x.retry}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
