import { useState } from 'react';
import { applyProxy, networkInfo, loadExample, resetAccount, setDesk, setSettingsSection, testConnection, updateSettings } from '../state/store';
import { LiveDesk } from './LiveDesk';
import { PaperParams } from './PaperParams';
import { useApp } from './ui';

const SECTIONS = ['外观与显示', '模拟参数', '实盘状态', '网络与代理', '交易成本', '通知', '数据存储', '关于'];

export function SettingsPage() {
  const app = useApp();
  const section = app.settingsSection;
  return (
    <section className="screen">
      <div className="pagehead"><div><h2>设置</h2></div></div>
      <div style={{ display: 'grid', gridTemplateColumns: '200px minmax(0,1fr)', gap: 12, flex: 1, minHeight: 0 }}>
        <div className="card" style={{ padding: 8 }}>
          {SECTIONS.map((t) => (
            <button key={t} className={`menu-item ${section === t ? 'on' : ''}`} onClick={() => setSettingsSection(t)}>{t}</button>
          ))}
        </div>
        {section === '外观与显示' ? <Appearance /> : null}
        {section === '模拟参数' ? <div style={{ alignContent: 'start' }}><PaperParams /></div> : null}
        {section === '实盘状态' ? <LiveDesk onPaper={() => setDesk('paper')} /> : null}
        {section === '网络与代理' ? <ProxyCard /> : null}
        {section === '交易成本' ? <CostCard /> : null}
        {section === '通知' ? <NotifyCard /> : null}
        {section === '数据存储' ? <DataCard /> : null}
        {section === '关于' ? <AboutCard /> : null}
      </div>
    </section>
  );
}

function Appearance() {
  const app = useApp();
  return (
    <div style={{ alignContent: 'start' }}>
      <div className="card pad">
        <h3>主题</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10, marginTop: 12 }}>
          <Swatch title="深色" on={app.settings.theme === 'dark'} bg="#0a0c10" p="#171c24" click={() => updateSettings({ theme: 'dark' })} />
          <Swatch title="浅色" on={app.settings.theme === 'light'} bg="#f4f3ef" p="#ffffff" click={() => updateSettings({ theme: 'light' })} />
          <Swatch title="跟随系统" on={app.settings.theme === 'system'} bg="linear-gradient(90deg,#0a0c10 50%,#f4f3ef 50%)" p="#cfcfcf" click={() => updateSettings({ theme: 'system' })} />
        </div>
        <h3 style={{ marginTop: 20 }}>涨跌颜色</h3>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 12 }}>
          <button className={`swatch ${app.settings.upColor === 'red' ? 'on' : ''}`} onClick={() => updateSettings({ upColor: 'red' })} style={{ padding: 12, textAlign: 'left' }}>
            <div style={{ display: 'flex', gap: 12, fontWeight: 600 }} className="num"><span className="up">▲ +1.42%</span><span className="down">▼ −0.58%</span></div>
            <div style={{ fontSize: 12, marginTop: 8 }}>红涨绿跌 <span className="dim">· 国内习惯</span></div>
          </button>
          <button className={`swatch ${app.settings.upColor === 'green' ? 'on' : ''}`} onClick={() => updateSettings({ upColor: 'green' })} style={{ padding: 12, textAlign: 'left' }}>
            <div style={{ display: 'flex', gap: 12, fontWeight: 600 }} className="num"><span style={{ color: '#2bb58a' }}>▲ +1.42%</span><span style={{ color: '#f0525d' }}>▼ −0.58%</span></div>
            <div style={{ fontSize: 12, marginTop: 8, color: 'var(--t2)' }}>绿涨红跌 <span className="dim">· 国际习惯</span></div>
          </button>
        </div>
        <div className="dim" style={{ fontSize: 11.5, marginTop: 10 }}>涨跌同时用 ▲▼ 和 +/− 号表示，不只依赖颜色。</div>
        <h3 style={{ marginTop: 20 }}>界面密度</h3>
        <div className="seg" style={{ marginTop: 10 }}>
          {([['compact', '紧凑'], ['standard', '标准'], ['loose', '宽松']] as const).map(([id, label]) => (
            <button key={id} className={app.settings.density === id ? 'on' : ''} onClick={() => updateSettings({ density: id })}>{label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Swatch({ title, on, bg, p, click }: { title: string; on: boolean; bg: string; p: string; click: () => void }) {
  return (
    <button className={`swatch ${on ? 'on' : ''}`} onClick={click}>
      <div className="preview" style={{ background: bg }}>
        <i style={{ position: 'absolute', left: 8, top: 8, bottom: 8, width: 18, borderRadius: 3, background: p }} />
        <i style={{ position: 'absolute', left: 32, right: 8, top: 8, height: 22, borderRadius: 3, background: p }} />
        <i style={{ position: 'absolute', left: 32, right: 8, top: 36, bottom: 8, borderRadius: 3, background: p }} />
      </div>
      <div style={{ textAlign: 'center', marginTop: 7, fontSize: 12, color: on ? 'var(--text)' : 'var(--t2)' }}>{title}</div>
    </button>
  );
}

function ProxyRow() {
  const app = useApp();
  const [msg, setMsg] = useState('');
  const [proxy, setProxy] = useState(app.settings.proxy);
  return (
    <>
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <input className="field num mut" style={{ flex: 1 }} value={proxy} placeholder="留空跟随系统 VPN / 代理" onChange={(e) => setProxy(e.target.value)} />
        <button className="btn pri" onClick={() => void applyProxy(proxy).then(setMsg)}>应用并重连</button>
        <button className="btn" onClick={() => void testConnection().then(setMsg)}>测试连接</button>
      </div>
      {msg ? <div className="dim" style={{ marginTop: 8, fontSize: 12 }}>{msg}</div> : null}
    </>
  );
}
function ProxyCard() {
  return (
    <div className="card pad">
      <h3>网络代理</h3>
      <p className="mut" style={{ marginTop: 8, lineHeight: 1.6 }}>使用 VPN 时通常留空即可。需要手动代理时填写 HTTP、HTTPS 或 SOCKS5 地址，不要填写账号密码。应用后公开接口与行情推送一起切换。</p>
      <p>{networkInfo().summary}</p>
      <ProxyRow />
    </div>
  );
}
function CostCard() {
  const app = useApp();
  return (
    <div className="card pad">
      <h3>交易成本</h3>
      <p className="dim" style={{ marginTop: 8, fontSize: 12 }}>模拟盘里的滑点和吃单费可以随时改，挂单费率仍是 0.02%。策略规则改不了这些默认值，但模拟撮合会用你保存的数字。</p>
      <div className="lbl" style={{ marginTop: 16 }}>滑点（基点，1 基点 = 0.01%）</div>
      <input className="field num" type="number" min={0} max={50} value={app.settings.slippageBps} onChange={(e) => updateSettings({ slippageBps: Math.max(0, Math.min(50, Number(e.target.value) || 0)) })} />
      <div className="lbl" style={{ marginTop: 16 }}>吃单费（基点）</div>
      <input className="field num" type="number" min={0} max={50} value={app.settings.takerFeeBps} onChange={(e) => updateSettings({ takerFeeBps: Math.max(0, Math.min(50, Number(e.target.value) || 0)) })} />
      <p className="dim" style={{ marginTop: 8, fontSize: 12 }}>同一根 K 线同时碰到止损和止盈时，回测按止损成交。</p>
    </div>
  );
}
function NotifyCard() {
  const app = useApp();
  return (
    <div className="card pad">
      <h3>通知</h3>
      <label style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <input type="checkbox" checked={app.settings.notify} onChange={(e) => updateSettings({ notify: e.target.checked })} />
        风控拦截时尝试系统通知
      </label>
      <p className="dim" style={{ marginTop: 8 }}>浏览器可能会再问一次是否允许通知。</p>
    </div>
  );
}
function DataCard() {
  const app = useApp();
  return (
    <div className="card pad">
      <h3>数据存储</h3>
      <p className="mut" style={{ marginTop: 8, lineHeight: 1.65 }}>模拟账本、自选、笔记和设置保存在本机。密钥不在这份状态里。K 线快照随程序发布，标成快照。</p>
      <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
        <button className="btn" onClick={() => {
          const blob = new Blob([localStorage.getItem('qw.v1') || '{}'], { type: 'application/json' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'paper-state.json';
          a.click();
        }}>导出账本</button>
        <button className="btn" onClick={() => loadExample()}>载入示例账本</button>
        <button className="btn danger" onClick={() => resetAccount()}>清空模拟账本</button>
      </div>
      <p className="dim" style={{ marginTop: 10, fontSize: 12 }}>当前{app.account.example ? '是示例账本。' : '是空白或你自己的模拟账本。'} 示例持仓的开仓价来自预览稿，浮动盈亏用公开价重算，不要当成业绩。</p>
    </div>
  );
}
function AboutCard() {
  return (
    <div className="card pad">
      <h3>关于</h3>
      <p className="mut" style={{ marginTop: 10, lineHeight: 1.7, maxWidth: 680 }}>
        量化工作台 0.1.0。交易范围只有币安 USD-M 的 BTCUSDT、ETHUSDT、美股 EQUITY 永续和韩股 KR_EQUITY 永续。
        行情走公开 REST。fapi.binance.com 若返回 451，会改试 www.binance.com/fapi 的只读行情，再不行就用随包快照。
        没有实盘单、没有测试网单、不在界面里收取 API 密钥。模拟资金、单笔保证金和杠杆区间可以在模拟盘里改。计划亏损仍是权益的 0.5%。
      </p>
    </div>
  );
}
