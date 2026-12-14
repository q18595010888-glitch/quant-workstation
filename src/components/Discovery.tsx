import { useMemo, useState } from "react";
import {
  assets,
  names,
  experiment,
  portfolio,
  calendar,
} from "../suite/factor200";
import checks from "../suite/margin200.json";
import { LineChart } from "./charts";
const f = (v: number | null, d = 2) => (v === null ? "—" : v.toFixed(d));
const period = (year: string) =>
  calendar.filter((d) => !year || d.startsWith(year));
const factorInfo = [
  "按过去七日涨幅排序，检查强弱能否延续。",
  "按过去七个日收益的标准差从低到高排序。",
  "按过去七日已结算费率之和从低到高排序。",
  "按最近七日与此前七日成交额比值从高到低排序。",
  "同时做多六个币，作为方向性对照，风险敞口不同。",
];
function annual(a: string, b: string) {
  return names.map((_, i) =>
    experiment(i, calendar.indexOf(a), calendar.indexOf(b)),
  );
}
const cuts = ["2024", "2025", "2026"].map((y) => {
  const d = period(y);
  return annual(d[0], d.at(-1)!);
});
const flagged = checks.filter((x) => x.first);
type Note = { at: string; key: string; stage: string; text: string };
const storage = "research-06.audit";
function read(): Note[] {
  try {
    const list = JSON.parse(localStorage.getItem(storage) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
export function Discovery() {
  const [start, from] = useState(calendar[0]),
    [end, to] = useState(calendar.at(-1)!),
    [index, pick] = useState(0),
    [tab, open] = useState(0);
  const [weights, weight] = useState([1, 1, 1, 1]),
    [notes, record] = useState(read),
    [text, edit] = useState(""),
    [warn, tell] = useState("");
  const valid =
    calendar.indexOf(end) - calendar.indexOf(start) >= 21 &&
    calendar.includes(start) &&
    calendar.includes(end);
  const runs = useMemo(
    () => (valid ? annual(start, end) : []),
    [valid, start, end],
  );
  const r = runs[index],
    book = valid ? portfolio(runs.slice(0, 4), weights) : null;
  const key = [start, end, names[index]].join(" / ");
  function add(stage: string) {
    const entries = [
      { at: new Date().toISOString(), key, stage, text: text.trim() },
      ...notes,
    ];
    try {
      localStorage.setItem(storage, JSON.stringify(entries));
      record(entries);
      edit("");
      tell("已记录 · 模拟账户不受影响");
    } catch {
      tell("写入失败，请检查本机存储");
    }
  }
  return (
    <section className="evidence study200">
      <header>
        <div>
          <small>06　/　FACTOR LAB　·　历史开发数据</small>
          <h2>
            因子实验室　<small>六个永续合约 · 无独立验证</small>
          </h2>
        </div>
        <div className="strategy-switch">
          {["研究结论", "因子明细", "组合风险", "对冲压力", "复核记录"].map(
            (n, i) => (
              <button key={n} onClick={() => open(i)} aria-pressed={tab === i}>
                {n}
              </button>
            ),
          )}
        </div>
      </header>
      {tab === 3 ? (
        <article className="card block200">
          <h2>空头抵押金压力　·　2024.01 — 2026.11</h2>
          <p>
            假设空头现金等于开仓名义，现货不转账。{checks.length} 段持有期中有{" "}
            {flagged.length}{" "}
            段出现现金耗尽风险。以小时最高标记价估算，不含维持保证金，实际可能更早触发风险。
          </p>
          <table>
            <thead>
              <tr>
                {[
                  "标的",
                  "规则",
                  "入场 UTC",
                  "退出 UTC",
                  "现金需求峰值 / 入场名义",
                  "首次触线 UTC",
                ].map((v) => (
                  <th key={v}>{v}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...checks]
                .sort((a, b) => b.peak - a.peak)
                .map((x) => (
                  <tr key={x.asset + x.rule + x.entry}>
                    <td>{x.asset}</td>
                    <td>{x.rule}</td>
                    <td>{x.entry.slice(0, 16)}</td>
                    <td>{x.exit.slice(0, 16)}</td>
                    <td className={x.first ? "bad200" : ""}>
                      {f(100 * x.peak)}%
                    </td>
                    <td>{x.first.slice(0, 16) || "未触线"}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </article>
      ) : (
        <>
          <div className="strategy-switch range200">
            UTC{" "}
            <input
              type="date"
              aria-label="起始日"
              min={calendar[0]}
              max={calendar.at(-1)}
              value={start}
              onChange={(e) => from(e.target.value)}
            />
            至
            <input
              type="date"
              aria-label="截止日"
              min={calendar[0]}
              max={calendar.at(-1)}
              value={end}
              onChange={(e) => to(e.target.value)}
            />
            {["", "2024", "2025", "2026"].map((y) => (
              <button
                key={y}
                onClick={() => {
                  const d = period(y);
                  from(d[0]);
                  to(d.at(-1)!);
                }}
              >
                {y || "全期"}
              </button>
            ))}
            <div className="spacer" />
            <small>{assets.join("　")}</small>
          </div>
          {!valid ? (
            <p>请选择归档内至少 22 个自然日。</p>
          ) : (
            <>
              {tab === 0 && (
                <>
                  <div className="grid200">
                    {runs.slice(0, 4).map((a, i) => (
                      <button
                        key={i}
                        className="card"
                        aria-pressed={index === i}
                        onClick={() => pick(i)}
                      >
                        <span>
                          {a.name}　·　{a.status}
                        </span>
                        <strong>
                          {f(a.net)} <small>bp / 周</small>
                        </strong>
                        <small>
                          滑点翻倍 {f(a.stress)}　·　{a.n} 窗
                        </small>
                      </button>
                    ))}
                  </div>
                  <article className="card block200">
                    <h3>
                      {r.name}　·　累计净损益{" "}
                      <small>
                        　蓝线为当前策略，灰线为六币等权多头，单位 bp
                      </small>
                    </h3>
                    <div style={{ height: 210 }}>
                      <LineChart
                        series={[
                          {
                            v: r.path,
                            c: "#68aaff",
                            w: 2,
                            fill: "rgba(64,144,255,.15)",
                          },
                          { v: runs[4].path, c: "#9daec6", dash: [4, 4] },
                        ]}
                        format={(x) => f(x, 0)}
                      />
                    </div>
                    <p>
                      {factorInfo[index]}　净均 95% 区间{" "}
                      {r.low === null
                        ? "样本不足"
                        : f(r.low) + " 至 " + f(r.high) + " bp"}
                      　·　周末值最大回撤 {f(r.dd)} bp　·　净正比例{" "}
                      {f(r.positive)}%
                    </p>
                    <h3>固定分段复核 · 各段重新预热，独立重放</h3>
                    <p>
                      {cuts.map((group, i) => (
                        <span key={i}>
                          {2024 + i} 年　{f(group[index].net)} bp / 周　　{" "}
                        </span>
                      ))}
                      {index !== 4 && cuts.some((g) => g[index].net <= 0)
                        ? "存在非正年份，禁止晋级"
                        : "仅对照研究"}
                    </p>
                    <div className="strategy-switch">
                      <button onClick={() => open(1)}>查看分组与每条腿</button>
                      <button onClick={() => open(4)}>写复核意见</button>
                    </div>
                  </article>
                </>
              )}
              {tab === 1 && (
                <article className="card block200">
                  <h3>Rank IC · 因子排名与随后价格涨跌排名的相关性</h3>
                  <p>
                    每个周起点计算一次，IC
                    未扣成本。净均按四腿名义等权计费。点击策略展开窗口。
                  </p>
                  <table>
                    <thead>
                      <tr>
                        {[
                          "因子",
                          "1 天",
                          "3 天",
                          "7 天",
                          "七日净均 bp",
                          "压力 bp",
                        ].map((t) => (
                          <th key={t}>{t}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {runs.map((a, i) => (
                        <tr key={i} className={index === i ? "active200" : ""}>
                          <td>
                            <button onClick={() => pick(i)}>{a.name}</button>
                          </td>
                          {a.ic.map((v, h) => (
                            <td key={h}>{f(v, 3)}</td>
                          ))}
                          <td>{f(a.net)}</td>
                          <td>{f(a.stress)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <h3>{r.name}　·　每周 01:00 UTC 成交</h3>
                  {r.windows
                    .slice()
                    .reverse()
                    .map((w) => (
                      <details key={w.date}>
                        <summary>
                          {w.date} → {w.exit}　净 {f(w.net)} bp
                        </summary>
                        {w.legs.map((l) => (
                          <p key={l.symbol}>
                            {l.sign > 0 ? "多" : "空"} {l.symbol}　{l.p} → {l.q}
                            　毛 {f(l.gross)}　手续费 {f(l.fee)}　滑点{" "}
                            {f(l.slip)}　资金费 {f(l.funding)}　净 {f(l.net)}
                          </p>
                        ))}
                      </details>
                    ))}
                </article>
              )}
              {tab === 2 && (
                <article className="card block200">
                  <h3>组合压力测试 · 相对权重仅供本页假设</h3>
                  <p>
                    未合并账户，未抵消重复委托。同周损益按输入比例归一化。风险贡献为对组合方差的贡献，可以为负。
                  </p>
                  <div className="grid200">
                    {weights.map((v, i) => (
                      <label key={i}>
                        {names[i]}{" "}
                        <input
                          type="number"
                          min="0"
                          max="100"
                          value={v}
                          onChange={(e) =>
                            weight(
                              weights.map((w, j) =>
                                j === i
                                  ? Math.min(100, Math.max(0, +e.target.value))
                                  : w,
                              ),
                            )
                          }
                        />
                      </label>
                    ))}
                  </div>
                  {book ? (
                    <>
                      <p>
                        周净均 {f(book.mu)} bp　·　压力 {f(book.stress)}{" "}
                        bp　·　最差周 {f(book.worst)} bp　·　同时亏损{" "}
                        {book.allLoss} / {r.n} 周
                      </p>
                      <table>
                        <thead>
                          <tr>
                            {[
                              "相关矩阵",
                              ...names.slice(0, 4),
                              "权重",
                              "风险贡献",
                            ].map((x) => (
                              <th key={x}>{x}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {book.correlation.map((a, i) => (
                            <tr key={i}>
                              <td>{names[i]}</td>
                              {a.map((v, j) => (
                                <td
                                  key={j}
                                  style={{
                                    background:
                                      "rgba(" +
                                      (v && v < 0
                                        ? "218,90,127"
                                        : "55,129,244") +
                                      "," +
                                      Math.abs(v || 0) * 0.55 +
                                      ")",
                                  }}
                                >
                                  {f(v)}
                                </td>
                              ))}
                              <td>{f(100 * book.w[i])}%</td>
                              <td>
                                {book.contribution[i] === null
                                  ? "—"
                                  : f(100 * book.contribution[i]!) + "%"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </>
                  ) : (
                    <p>请至少选择一项非零权重。</p>
                  )}
                </article>
              )}
              {tab === 4 && (
                <article className="card block200">
                  <h3>研究 06 · 本机复核历史</h3>
                  <p>
                    {key}　·　{r.status}　·　独立验证锁定
                  </p>
                  <textarea
                    aria-label="复核依据"
                    placeholder="记录反例、数据缺口或需要复测的假设"
                    value={text}
                    onChange={(e) => edit(e.target.value)}
                  />
                  <div className="strategy-switch">
                    {["观察", "待复测", "暂停", "淘汰"].map((s) => (
                      <button key={s} onClick={() => add(s)}>
                        {s}
                      </button>
                    ))}
                    {warn}
                  </div>
                  {notes.map((n) => (
                    <p key={n.at}>
                      {n.at}　{n.key}　{n.stage}　{n.text}
                    </p>
                  ))}
                </article>
              )}
              <p>
                冻结规则 · 14 日预热，00:00 按已结束数据排序，01:00
                多前二空末二，七天后平仓。每边吃单 5 bp、滑点 2
                bp，结算费率按小时开盘标记价估算。固定币池有存活偏差，未模拟强平、冲击与转账。
              </p>
            </>
          )}
        </>
      )}
    </section>
  );
}
