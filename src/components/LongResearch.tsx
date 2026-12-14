import { useState } from "react";
import { replay72, stats72 } from "../suite/replay72";
const fmt = (v?: number) => (v == null ? "—" : v.toFixed(2));
const runs = ([7, 5, 3] as const).map((d) => ({ d, groups: replay72(d) }));
export function LongResearch() {
  const [name, select] = useState("BTC趋势");
  const [run, setRun] = useState(0);
  const { groups, d } = runs[run];
  const rows = groups.get(name)!;
  const reviewKey = "paper.review.20261212." + name + "." + d;
  const [, refresh] = useState(0);
  const [error, setError] = useState(false);
  const trend = name.endsWith("趋势");
  const baseline = ["BTC多", "ETH多", "固定配对"].includes(name);
  const verdict = baseline
    ? "固定基准"
    : !rows.length
      ? "无成交 · 证据不足"
      : d !== 7 && (trend || name === "相对强弱")
        ? "探索 · 禁止晋级"
        : trend
          ? "观察 · 95% 区间跨零 " +
            (name === "BTC趋势" ? "[−36.56, 224.56]" : "[−53.86, 241.90]")
          : "淘汰 · 净均值非正";
  function mark(value: string) {
    try {
      localStorage.setItem(reviewKey, value);
      refresh((x) => x + 1);
    } catch {
      setError(true);
    }
  }
  let review = "待复核";
  try {
    review = localStorage.getItem(reviewKey) || review;
  } catch {
    review = "存储不可用";
  }
  return (
    <section className="long72">
      <h2>
        多日策略研究 <small>开发集 · 2026.07.01 — 12.12 · UTC</small>
      </h2>
      <p>
        每 72 小时重放一次，信号后 1
        分钟开盘进场。独立统计，未通过独立验证。以下数值为每笔基点，回撤按平仓累计。
      </p>
      <div className="strategy-switch">
        趋势与强弱回看{" "}
        {runs.map(({ d }, i) => (
          <button key={d} aria-pressed={run === i} onClick={() => setRun(i)}>
            {d} 天 · {i ? "探索" : "原方案"}
          </button>
        ))}
      </div>
      <table>
        <thead>
          <tr>
            {"组合 笔数 毛收益 手续费 滑点 资金费 净收益 滑点翻倍 净正% 最大回撤"
              .split(" ")
              .map((k) => (
                <th key={k}>{k}</th>
              ))}
          </tr>
        </thead>
        <tbody>
          {Array.from(groups, ([key, list]) => {
            const r = stats72(list);
            return (
              <tr
                key={key}
                className={key === name ? "chosen" : ""}
                onClick={() => select(key)}
              >
                <td>
                  <button onClick={() => select(key)}>{key}</button>
                </td>
                <td>{list.length}</td>
                {[
                  r?.gross,
                  r?.fee,
                  r?.impact,
                  r?.cash,
                  r?.net,
                  r?.stress,
                  r?.positive,
                  r?.dd,
                ].map((x, i) => (
                  <td key={i}>{fmt(x)}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p>
        手续费和滑点列显示支出。每边吃单永续 5 bp、现货 10 bp，滑点 2
        bp。实际结算正费率多付空收。期现按现货名义，其余按总名义。
      </p>
      <h3>
        {name} · {verdict}
      </h3>
      <p>
        趋势跟随过去涨跌，强弱等名义多强空弱，固定配对多 BTC 空
        ETH。常驻每窗多现货空永续，条件组要求过去七日资金费折算三天超过 38 bp。
      </p>
      <div className="strategy-switch">
        本机复核 · {error ? "写入失败" : review}
        {["待复核", "已核对", "有疑问"].map((v) => (
          <button key={v} onClick={() => mark(v)} aria-pressed={review === v}>
            {v}
          </button>
        ))}
        <small>仅记录意见，不启动模拟</small>
      </div>
      <p>
        按信号前 {d} 天标的涨跌分组（配对按 BTC）{" "}
        {["上涨", "下跌", "持平"].map((k) => {
          const a = rows.filter((x) => x.regime === k);
          return (
            <span key={k}>
              　{k} {a.length} 笔 · 净均 {fmt(stats72(a)?.net)}
            </span>
          );
        })}
      </p>
      <details>
        <summary>
          滚动检查 · 前 12 窗与随后 4 窗净均值，步长 4 窗，无重新拟合
        </summary>
        {rows.length < 16
          ? "样本不足"
          : rows.map((r, i) =>
              i >= 12 && i % 4 === 0 && i + 4 <= rows.length ? (
                <p key={i}>
                  {r.date}　{fmt(stats72(rows.slice(i - 12, i))?.net)} →{" "}
                  {fmt(stats72(rows.slice(i, i + 4))?.net)} bp
                </p>
              ) : null,
            )}
      </details>
      <details>
        <summary>逐窗明细 · 信号日 00:00 UTC</summary>
        {rows.map((r) => (
          <p key={r.date}>
            {r.date}　{r.direction}　毛 {fmt(r.gross)}　净 {fmt(r.net)} bp
          </p>
        ))}
      </details>
    </section>
  );
}
