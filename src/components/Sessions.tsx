import { useState } from "react";
import { median, quantile } from "simple-statistics";
import full from "../suite/sessions208.json";
import regular from "../suite/sessions207.json";
import hours from "../suite/hours208.json";
const names: Record<string, string[]> = {
  U: "缺口回补 起段方向 均价回归 段末顺势 买盘吸收 跨段延续 区间失败 后段反转".split(
    " ",
  ),
  K: "缺口确认 上段反转 下影修复 均价穿越 成交失衡 末段回归 趋势中断 末段再定价".split(
    " ",
  ),
  C: "亚洲时段反转 欧美接力 费率拥挤反转 周末均价修复 主动流量换向 区间位置 前日趋势回撤 费率价格背离".split(
    " ",
  ),
};
const f = (v: number | null) => v?.toFixed(2) ?? "—";
export function Sessions() {
  const [m, set] = useState(""),
    [control, toggle] = useState(false);
  const rows = (control ? regular : full)
    .filter((x) => x.rule.startsWith(m))
    .sort((a, b) => b.net - a.net);
  const v = rows.map((x) => x.net);
  return (
    <section className="evidence study200">
      <header>
        <div>
          <small>BINANCE USDⓈ-M　/　2026.07.01 — 12.12</small>
          <h2>
            全天候研究　<small>24 条规则 · 开发样本 · 未独立验证</small>
          </h2>
        </div>
        <div className="strategy-switch">
          {["全部", "美股合约", "韩股合约", "加密永续"].map((t, i) => (
            <button
              key={t}
              aria-pressed={m === " UKC"[i].trim()}
              onClick={() => set(" UKC"[i].trim())}
            >
              {t}
            </button>
          ))}
        </div>
      </header>
      <div className="strategy-switch">
        <button aria-pressed={!control} onClick={() => toggle(false)}>
          全天 24/7
        </button>
        <button aria-pressed={control} onClick={() => toggle(true)}>
          底层正盘对照
        </button>
      </div>
      <p>
        股票相关永续全天可交易。全天版以 UTC 00、08、16
        点分段，正盘版按底层交易时段计算。加密规则沿用全天。两组共用数据。
      </p>
      <article className="card block200">
        <h3>
          {rows.length} 组　净均值中位数 {f(median(v))} bp　四分位范围{" "}
          {f(quantile(v, 0.25))} 至 {f(quantile(v, 0.75))} bp
        </h3>
        <p>
          每笔均值 · bp　单边手续费 5，滑点 2，压力滑点
          4，资金费按结算计。展开查看时段。分钟价未模拟深度冲击，固定标的有选择偏差。
        </p>
        <table>
          <thead>
            <tr>
              {[
                "规则 / 合约",
                "笔数",
                "毛额",
                "扣费",
                "扣滑点",
                "资金费",
                "净额",
                "压力",
                "净均值区间",
                "结论",
              ].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.rule + x.symbol}>
                <td>
                  <details>
                    <summary>
                      {x.rule}　{names[x.rule[0]][+x.rule[1] - 1]} · {x.symbol}
                    </summary>
                    {!control &&
                      hours
                        .filter(
                          (y) => y.rule === x.rule && y.symbol === x.symbol,
                        )
                        .map((y) => (
                          <p key={y.session}>
                            {y.session}　{y.n} 笔　净 {f(y.net)}
                          </p>
                        ))}
                    前半 {f(x.first)}　后半 {f(x.second)}
                  </details>
                </td>
                <td>{x.n}</td>
                {[
                  x.gross,
                  x.afterFee,
                  x.afterSlip,
                  x.funding,
                  x.net,
                  x.stress,
                ].map((n, i) => (
                  <td key={i} className={i < 4 ? "" : n > 0 ? "up" : "down"}>
                    {f(n)}
                  </td>
                ))}
                <td>
                  {f(x.low)} ～ {f(x.high)}
                </td>
                <td>{x.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </article>
    </section>
  );
}
