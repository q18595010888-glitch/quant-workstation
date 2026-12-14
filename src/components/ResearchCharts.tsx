import { useState } from "react";
import { days, jobs, label, type Run } from "../suite/lab150";
import { LineChart } from "./charts";
type Row = { run: Run; total: number; dd: number; n: number };
function curve(x: number[]) {
  const path = [0],
    dd = [0];
  let peak = 0;
  for (const v of x) {
    const y = path[path.length - 1] + v;
    path.push(y);
    peak = Math.max(peak, y);
    dd.push(y - peak);
  }
  return { path, dd };
}
export function relation(x: number[], y: number[]) {
  if (!x.length || x.length !== y.length) return null;
  const mx = x.reduce((a, b) => a + b) / x.length,
    my = y.reduce((a, b) => a + b) / y.length;
  let a = 0,
    b = 0,
    c = 0,
    both = 0;
  x.forEach((v, i) => {
    a += (v - mx) ** 2;
    b += (y[i] - my) ** 2;
    c += (v - mx) * (y[i] - my);
    if (v < 0 && y[i] < 0) both++;
  });
  return a && b ? { corr: c / Math.sqrt(a * b), both } : null;
}
const fmt = (n: number) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 1 });
export function ResearchCharts({
  rows,
  index,
  start,
  select,
}: {
  rows: Row[];
  index: number;
  start: number;
  select: (i: number) => void;
}) {
  const [mode, set] = useState(0),
    [base, compare] = useState(-1);
  const x = rows[index].run.daily,
    main = curve(x);
  const b = base < 0 ? Array(x.length).fill(0) : rows[base].run.daily;
  const ref = curve(b),
    monthly = new Map<string, number>();
  x.forEach((v, i) => {
    const key = days[start + i + 1].slice(0, 7);
    monthly.set(key, (monthly.get(key) ?? 0) + v);
  });
  const years = [...new Set([...monthly.keys()].map((k) => k.slice(0, 4)))];
  const scale = Math.max(1, ...Array.from(monthly.values()).map(Math.abs));
  const r = relation(x, b);
  const list = [
    ...new Set([index, base, 4, 14, 3, 13, 9, 8, 18].filter((i) => i >= 0)),
  ];
  return (
    <article className="card analytics150">
      <div className="strategy-switch">
        {["累计净损益", "回撤与月份", "策略相关性"].map((t, i) => (
          <button key={t} aria-pressed={mode === i} onClick={() => set(i)}>
            {t}
          </button>
        ))}
        <div className="spacer" />
        对照
        <select
          aria-label="对照组合"
          value={base}
          onChange={(e) => compare(+e.target.value)}
        >
          <option value={-1}>空仓</option>
          {jobs.map((j, i) => (
            <option value={i} key={i}>
              {label(j)}
            </option>
          ))}
        </select>
      </div>
      <div className="legend150">
        <b>{label(jobs[index])}</b>　{fmt(rows[index].total)} bp　{" "}
        <span>
          ┄ {base < 0 ? "空仓" : label(jobs[base])}　{fmt(ref.path.at(-1)!)} bp
        </span>
        　差额 {fmt(rows[index].total - ref.path.at(-1)!)} bp　
        {r
          ? "相关 " +
            r.corr.toFixed(2) +
            " · 共同亏损 " +
            r.both +
            " / " +
            x.length +
            " 天"
          : "相关性 —"}
      </div>
      {mode === 2 ? (
        <div className="scroll">
          <table className="corr150">
            <thead>
              <tr>
                <th>日净损益 · 点击切换</th>
                {list.map((i) => (
                  <th key={i} title={label(jobs[i])}>
                    #{i + 1}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.map((i) => (
                <tr key={i}>
                  <td>
                    <button onClick={() => select(i)}>
                      #{i + 1}　{label(jobs[i])}
                    </button>
                  </td>
                  {list.map((j) => {
                    const m = relation(rows[i].run.daily, rows[j].run.daily);
                    return (
                      <td
                        key={j}
                        title={
                          label(jobs[j]) +
                          " · 共同亏损 " +
                          (m?.both ?? "—") +
                          " 天"
                        }
                        style={{
                          background: m
                            ? "rgba(" +
                              (m.corr >= 0 ? "70,139,247" : "228,110,140") +
                              "," +
                              Math.abs(m.corr) * 0.6 +
                              ")"
                            : "",
                        }}
                      >
                        {m ? m.corr.toFixed(2) : "—"}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <small>
            当前选择与主要历史对照。无波动无法计算。独立模拟账户未纳入。
          </small>
        </div>
      ) : (
        <>
          <div style={{ height: mode ? 126 : 196 }}>
            <LineChart
              series={[
                {
                  v: mode ? main.dd : main.path,
                  c: mode ? "#fb7191" : "#68aaff",
                  fill: mode ? "rgba(243,85,120,.15)" : "rgba(64,144,255,.18)",
                  w: 2,
                },
                { v: mode ? ref.dd : ref.path, c: "#94a5be", dash: [4, 4] },
              ]}
              format={fmt}
            />
          </div>
          <small>
            {days[start]}　→　{days[start + x.length]}　·　
            {mode
              ? "距各自历史峰值 / 月度净损益，按区间结束日归月，绿正红负"
              : "固定名义累计，未复利，含预热空仓日"}
            　·　bp
          </small>
          {mode === 1 && (
            <div className="scroll">
              <table className="corr150">
                <thead>
                  <tr>
                    <th>年度</th>
                    {Array.from({ length: 12 }, (_, i) => (
                      <th key={i}>{i + 1} 月</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {years.map((y) => (
                    <tr key={y}>
                      <th>{y}</th>
                      {Array.from({ length: 12 }, (_, i) => {
                        const v = monthly.get(
                          y + "-" + String(i + 1).padStart(2, "0"),
                        );
                        return (
                          <td
                            key={i}
                            style={{
                              background: v
                                ? "rgba(" +
                                  (v > 0 ? "37,189,144" : "236,68,108") +
                                  "," +
                                  (0.15 + (0.62 * Math.abs(v)) / scale) +
                                  ")"
                                : "",
                            }}
                          >
                            {v === undefined ? "—" : fmt(v)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </article>
  );
}
