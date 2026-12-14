import { useState } from "react";
import data from "../suite/study230.json";
import extra from "../suite/extra230.json";
import { LineChart } from "./charts";
const f = (v: number) => v.toFixed(2);
const pct = (v: number) => (100 * v).toFixed(1) + "%";
function table(head: string, body: (string | number)[][]) {
  return (
    <table>
      <thead>
        <tr>
          {head.split(" ").map((t) => (
            <th key={t}>{t}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {body.map((row, i) => (
          <tr key={i}>
            {row.map((v, j) => (
              <td key={j}>{v}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
export function Study230() {
  const [group, choose] = useState(0),
    [tab, open] = useState(0),
    [fold, pick] = useState(0),
    [index, select] = useState(0);
  const g = data[group],
    r = g.folds[fold],
    m = tab === 2 ? g.model : g.portfolio;
  const tabs = [
    "组合与分配",
    "36 条规则",
    "多因子挖掘",
    "策略相关性",
    "开源规则对照",
  ];
  return (
    <section className="evidence study200 research230">
      <header>
        <div>
          <small>RESEARCH　/　2.3　　历史开发样本 · 未通过独立验证</small>
          <h2>
            滚动验证　<small>训练 → 隔离 → 验证 → 隔离 → 测试</small>
          </h2>
        </div>
        {tab !== 4 && (
          <div className="strategy-switch">
            {data.map((x, i) => (
              <button
                key={x.label}
                disabled={tab === 2 && i === 1}
                aria-pressed={group === i}
                onClick={() => {
                  choose(i);
                  pick(0);
                  select(0);
                }}
              >
                {x.label}
              </button>
            ))}
          </div>
        )}
      </header>
      <div className="strategy-switch">
        {tabs.map((t, i) => (
          <button
            key={t}
            aria-pressed={tab === i}
            onClick={() => {
              open(i);
              pick(0);
              if (i === 2) choose(0);
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === 4 ? (
        <article className="card block200">
          <h3>3 小时独立对照 · 累计损益 bp</h3>
          <p>
            DT 区间突破 · VS 波幅动量。按笔记改写，反向换仓，2 ATR
            止损，风险预算 2%，名义上限 1 倍。每年重新开始，2026 截至 11
            月。固定本金，未模拟成交冲击。仅研究。
          </p>
          {table(
            "资产 规则 年份 成交笔数 止损次数 净额 双倍成本 压力去最佳一笔",
            extra.map((x) => [
              x.asset,
              x.rule,
              x.year,
              x.n,
              x.stops,
              f(x.net),
              f(x.stress),
              f(x.withoutBest),
            ]),
          )}
        </article>
      ) : (
        <>
          <p>
            {group
              ? "NVDA · SOXL · SKHYNIX · SAMSUNG　150 / 45 / 45 个八小时段，全天含周末"
              : "BTC · ETH · SOL · XRP · BNB · DOGE　52 / 13 / 13 周"}
            　各边界隔离一窗，末段可缩短。单边 5 + 2
            bp，压力加倍，计资金费。区间为分块重采样估计。
          </p>
          {(tab === 0 || tab === 2) && m && (
            <>
              <div className="stats230">
                {[
                  ["活跃 / 测试窗", m.active + " / " + m.n],
                  ["每窗净额 bp", m.active ? f(m.avg) : "空仓"],
                  ["压力均值 bp", m.active ? f(m.stress) : "—"],
                  [
                    "净均值 95% 区间",
                    m.active ? f(m.low) + " ~ " + f(m.high) : "—",
                  ],
                  ["窗末最大回撤", pct(m.dd / 10000)],
                ].map(([k, v]) => (
                  <div className="card" key={k}>
                    <small>{k}</small>
                    <strong>{v}</strong>
                  </div>
                ))}
              </div>
              {tab === 0 && m.active > 0 && (
                <article className="card block200">
                  <h3>
                    模拟组合累计净额　{f(m.total)} bp　
                    <small>固定本金 · 不复利 · 含空仓窗</small>
                  </h3>
                  <div style={{ height: 130 }}>
                    <LineChart
                      series={[{ v: [0, ...g.curve], c: "#69a9ff" }]}
                    />
                  </div>
                </article>
              )}
              <div className="strategy-switch">
                测试段{" "}
                {g.folds.map((_, i) => (
                  <button
                    key={i}
                    aria-pressed={fold === i}
                    onClick={() => pick(i)}
                  >
                    {i + 1}
                  </button>
                ))}
              </div>
              <article className="card block200">
                <small>
                  训练起 {r.training}　验证起 {r.validation}　测试窗起点{" "}
                  {r.start} 至 {r.end} UTC
                </small>
                {tab === 0 ? (
                  <>
                    <h3>
                      现金 {pct(r.cash)}　净均 {f(r.avg)} bp　压力 {f(r.stress)}{" "}
                      bp
                    </h3>
                    {r.cash === 1 ? (
                      <p>没有规则同时满足训练和验证条件，本段保持空仓。</p>
                    ) : (
                      Object.entries(r.allocation).map(([k, v]) => (
                        <p key={k}>
                          {k}　<progress max="1" value={Number(v)} />　
                          {pct(Number(v))}
                        </p>
                      ))
                    )}
                    {r.contributions.length > 0 &&
                      table(
                        "规则 训练压力均值 验证压力均值 净贡献bp 压力贡献bp",
                        r.contributions.map((x) => [
                          x.name,
                          f(x.train),
                          f(x.valid),
                          f(x.net),
                          f(x.stress),
                        ]),
                      )}
                    <p>
                      训练及验证压力均值须为正。按训练波动倒数分配，单项最多
                      35%，绝对相关达到 0.65
                      时剔除重复项。独立研究账本，不自动执行。
                    </p>
                  </>
                ) : (
                  "ic" in r &&
                  r.ic &&
                  r.model && (
                    <>
                      <h3>
                        选入 {r.model.selected} 个　验证压力{" "}
                        {f(r.model.validation)} bp　
                        {r.model.active
                          ? "测试均值 " + f(r.model.avg) + " bp"
                          : "未执行 · 空仓"}
                      </h3>
                      <p>
                        IC
                        衡量因子排名与下一周计资金费后收益排名的相关性。按训练期确定方向，相关去重，最多四项等权，多前二空后二。测试
                        IC 只供复核。
                      </p>
                      {table(
                        "因子 训练IC 验证IC 测试IC 入选方向",
                        r.ic.map((x) => [
                          x.name,
                          x.train.toFixed(3),
                          x.valid.toFixed(3),
                          x.test.toFixed(3),
                          x.sign === 1 ? "正向" : x.sign === -1 ? "反向" : "—",
                        ]),
                      )}
                    </>
                  )
                )}
              </article>
            </>
          )}
          {tab === 1 && (
            <article className="card block200">
              <h3>{g.results.length} 条 · 单独运行全部测试窗 · bp</h3>
              {table(
                "规则 活跃窗 净均 压力均值 下界 上界 最大回撤 压力非正段 结论",
                g.results.map((x) => [
                  x.name,
                  x.active,
                  f(x.avg),
                  f(x.stress),
                  f(x.low),
                  f(x.high),
                  f(x.dd),
                  x.bad,
                  x.state,
                ]),
              )}
            </article>
          )}
          {tab === 3 && (
            <article className="card block200">
              <h3>
                测试期净收益相关性　
                <select value={index} onChange={(e) => select(+e.target.value)}>
                  {g.results.map((x, i) => (
                    <option key={i} value={i}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </h3>
              <p>
                选中规则与其他规则的同期相关性，仅作事后诊断。组合筛选独立使用各段训练数据。
              </p>
              {g.matrix[index].map((v, i) => (
                <div key={i} className="bar230">
                  <span>{g.results[i].name}</span>
                  <div>
                    <i
                      style={{
                        left: 50 + Math.min(v, 0) * 50 + "%",
                        width: Math.abs(v) * 50 + "%",
                        background: v < 0 ? "#f48b98" : "#70adff",
                      }}
                    />
                  </div>
                  {v.toFixed(3)}
                </div>
              ))}
            </article>
          )}
        </>
      )}
    </section>
  );
}
