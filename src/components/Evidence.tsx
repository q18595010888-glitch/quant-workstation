import { ResearchCharts } from "./ResearchCharts";
import { useMemo, useState } from "react";
import {
  jobs,
  replay,
  days,
  assess,
  label,
  stress,
  familyTest,
} from "../suite/lab150";
const fmt = (x: number | null | undefined) =>
  x == null
    ? "—"
    : x.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
const periods = [
  ["全期", 0, days.length - 1],
  ["早期", 0, days.indexOf("2024-12-31")],
  ["中期", days.indexOf("2025-01-01"), days.indexOf("2025-12-31")],
  ["近期", days.indexOf("2026-01-01"), days.length - 1],
  ["原开发期", days.indexOf("2026-07-01"), days.length - 1],
  ...[365, 180, 90, 30].map(
    (n) => [n + " 天", days.length - n, days.length - 1] as const,
  ),
] as const;
const color = (x: number | null) =>
  x == null ? "" : x > 0 ? "profit" : x < 0 ? "loss" : "";
export function Evidence() {
  const [period, setPeriod] = useState(0),
    [index, setIndex] = useState(4),
    [, refresh] = useState(0);
  const [, start, end] = periods[period];
  const rows = useMemo(() => {
    const runs = jobs.map((j) => replay(j, start, end)),
      adj = familyTest(runs);
    return runs.map((run, i) => ({ run, ...assess(run), adj: adj[i] }));
  }, [start, end]);
  const job = jobs[index],
    r = rows[index];
  const s = useMemo(() => stress(r.run), [r]);
  const key = "research04.v1." + index + "." + period;
  const status = localStorage.getItem(key) || "历史研究";
  const decision =
    job.method === "固定多"
      ? "方向基准"
      : !r.n
        ? "无成交"
        : (r.stress ?? 0) <= 0
          ? "淘汰 · 压力均值非正"
          : r.n < 50
            ? "不足 50 笔"
            : !s || s.low <= 0
              ? "区间跨零"
              : "待独立验证";
  const rolling = useMemo(
    () =>
      Array.from(
        { length: Math.max(0, Math.floor((end - start + 1 - 180) / 90)) },
        (_, k) => {
          const i = start + 90 * k;
          return [
            days[i + 180],
            fmt(assess(replay(job, i, i + 179)).net),
            fmt(assess(replay(job, i + 180, i + 269)).net),
          ];
        },
      ),
    [start, end, job],
  );
  return (
    <section className="evidence">
      <header>
        <div>
          <small>04　/　STRATEGY RESEARCH</small>
          <h2>
            策略筛选　<small>仅开发 · 尚无晋级策略</small>
          </h2>
        </div>
        <div>
          {days[start]} — {days[end]}　UTC　
          <select
            aria-label="研究范围"
            value={period}
            onChange={(e) => setPeriod(+e.target.value)}
          >
            {periods.map(([n], i) => (
              <option key={i} value={i}>
                {n}
              </option>
            ))}
          </select>
        </div>
      </header>
      <details>
        <summary>指标说明 · 因子、夏普、拟合和策略筛选</summary>
        <p><b>因子</b> 是决策时已知的特征。例如七日动量用昨天收盘价除以七天前开盘价再减一。趋势规则按它的正负选择方向，费率对冲则研究资金费这个收益来源。表中盈利因子是另一项统计，等于盈利交易净额总和除以亏损交易净额绝对值总和。</p>
        <p><b>夏普比率 Sharpe</b> 用每日净损益基点均值除以每日标准差，再乘 √365。本页设无风险收益为零，按固定名义，包含空仓日。右侧对照只改变图表。分母为零显示 —。短样本和连续持仓可能夸大年化值。</p>
        <p><b>拟合</b> 是用数据确定模型参数。反复在同一段数据上挑出表现最好的周期，可能只是记住噪声，形成过拟合。滚动表重复运行固定规则，没有训练模型。全部区间均已看过，不能充当独立验证。</p>
        <p><b>风险</b>　最大回撤是每日累计损益从峰值到后续低点的最大差。Sortino 用负日损益相对零的均方根衡量下行风险。Calmar 近似用年化算术损益除以最大回撤。盈亏比比较平均赚和平均亏，前五占比高表示结果集中。</p>
        <p><b>稳健性</b>　1 bp 为 0.01%。压力测试将滑点翻倍。净均区间按连续三笔循环抽样，回撤按连续七日循环抽样，均重放千次。P95 是模拟回撤的第 95 百分位。多重比较 p 用当前 19 组共同抽取周区块，检验择优偏差，不代表未来亏损概率。</p>
      </details>
      <ResearchCharts
        rows={rows}
        index={index}
        start={start}
        select={setIndex}
      />
      <div className="matrix">
        <article className="card">
          <table>
            <thead>
              <tr>
                {[
                  "独立组合",
                  "笔数",
                  "净均 bp",
                  "滑点翻倍",
                  "盈亏因子",
                  "回撤 bp",
                ].map((k) => (
                  <th key={k}>{k}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((a, i) => (
                <tr
                  key={i}
                  className={i === index ? "selected" : ""}
                  onClick={() => setIndex(i)}
                >
                  <td>
                    <button>{label(jobs[i])}</button>
                  </td>
                  <td>{a.n}</td>
                  <td className={color(a.net)}>{fmt(a.net)}</td>
                  <td className={color(a.stress)}>{fmt(a.stress)}</td>
                  <td>{fmt(a.pf)}</td>
                  <td>{fmt(a.dd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </article>
        <article className="card detail150">
          <small>研究记录　/　{status}</small>
          <h2>{label(job)}</h2>
          <strong>{decision}</strong>
          <div className="tiles150">
            {[
              ["每笔净收益 bp", r.net],
              ["压力净均 bp", r.stress],
              ["净正比例 %", r.positive],
              ["盈亏比", r.payoff],
              ["最大连亏", r.streak],
              ["Sharpe", r.sharpe],
              ["Sortino", r.sortino],
              ["Calmar 近似", r.calmar],
              ["前五盈利占比 %", r.top5],
              ["费滑 / 毛利 %", r.costRatio],
              ["模拟回撤 P95 bp", s?.dd95],
              ["多重比较 p", r.n ? r.adj : null],
            ].map(([n, x]) => (
              <div key={n}>
                <small>{n}</small>
                <b>{fmt(x as number | null)}</b>
              </div>
            ))}
          </div>
          <p>
            净均 95% 区间　
            {!s ? "样本不足" : fmt(s.low) + " 至 " + fmt(s.high) + " bp"}
          </p>
          <h3>每笔归因　/　bp</h3>
          <p>
            毛 {fmt(r.gross)}　− 费 {fmt(r.fees)}　− 滑点 {fmt(r.slip)}　＋
            资金费 {fmt(r.funding)}
          </p>
          <p>
            永续 / 现货单边吃单 5 / 10 bp，滑点 2 bp。2026 年 7
            月前用结算小时开盘标记价估算。价差、深度、延迟冲击和强平未独立模拟。
          </p>
          <div className="strategy-switch">
            {["历史研究", "待复核", "暂停", "淘汰"].map((x) => (
              <button
                key={x}
                aria-pressed={status === x}
                onClick={() => {
                  localStorage.setItem(key, x);
                  refresh((n) => n + 1);
                }}
              >
                {x}
              </button>
            ))}
          </div>
          <small>
            仅标记当前范围的研究记录，不影响运行账户。独立验证未执行。
          </small>
        </article>
      </div>
      <details>
        <summary>市场状态与方向 · 信号前七日涨跌，配对按 BTC</summary>
        {[
          "上涨",
          "非上涨",
          ...new Set(r.run.trades.map((x) => x.direction)),
        ].map((k) => {
          const a = r.run.trades.filter(
            (t) => t.regime === k || t.direction === k,
          );
          return (
            <p key={k}>
              {k}　{a.length} 笔　净均{" "}
              {fmt(
                a.length ? a.reduce((v, t) => v + t.net, 0) / a.length : null,
              )}{" "}
              bp
            </p>
          );
        })}
      </details>
      <details>
        <summary>
          滚动检查 · 180 天对照与随后 90 天净均 bp，独立重放，不拟合
        </summary>
        {!rolling.length
          ? "范围不足"
          : rolling.map((x) => <p key={x[0]}>{x.join("　")}</p>)}
      </details>
      <details>
        <summary>逐笔记录 · UTC 01:00 执行</summary>
        {r.run.trades.map((t) => (
          <p key={t.entry}>
            {t.entry} → {t.exit}　{t.direction}　{t.inPrice} → {t.outPrice}　
            {t.reason}　净 {fmt(t.net)} bp
          </p>
        ))}
      </details>
    </section>
  );
}
