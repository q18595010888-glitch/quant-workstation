import { LIVE_TRADING } from '../engine/live';

const FACTS = [
  { title: '不下真实订单', body: '程序里没有发往币安的下单请求。这个板块不能把模拟盘切换成实盘。' },
  { title: '不下测试网订单', body: '也不连接测试网。撮合只在本机完成，价格用公开行情。' },
  { title: '不收取 API 密钥', body: '这里没有密钥输入框。不把密钥当作开启实盘的条件，也不为实盘保存密钥。' },
];

export function LiveDesk({ onPaper }: { onPaper: () => void }) {
  return (
    <section className="screen livedesk">
      <div className="pagehead">
        <div>
          <h2>实盘</h2>
          <p>这一阶段只做模拟。公开行情可以看，交易所下单通道没有接上。</p>
        </div>
        <div style={{ flex: 1 }} />
        <button className="btn pri" onClick={onPaper}>回到模拟盘</button>
      </div>
      <div className="livestatus">
        <span className="pill n">未开启</span>
        <b>实盘交易未接入</b>
        <span className="dim">左侧页面属于模拟盘。点它们会离开这里，回到模拟账本。</span>
      </div>
      <div className="livegrid">
        {FACTS.map((fact) => (
          <article key={fact.title} className="card pad">
            <h3>{fact.title}</h3>
            <p className="mut" style={{ marginTop: 8, lineHeight: 1.65 }}>{fact.body}</p>
          </article>
        ))}
      </div>
      <div className="card pad">
        <h3>现在能做的</h3>
        <p className="mut" style={{ marginTop: 8, lineHeight: 1.7, maxWidth: 720 }}>
          回到模拟盘之后，可以改模拟资金、单笔保证金、杠杆区间、滑点和吃单费。这些只影响之后的模拟开仓，不改已经记下的持仓和成交。
          {LIVE_TRADING.realOrders || LIVE_TRADING.testnetOrders || LIVE_TRADING.asksForApiKeys
            ? ''
            : ' 实盘、测试网和密钥入口都保持关闭。'}
        </p>
      </div>
    </section>
  );
}
