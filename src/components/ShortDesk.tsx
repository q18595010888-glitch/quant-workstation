import { useState } from "react";
import { control, download, useShort } from "../suite/watch240";
import { spec, ids, hold } from "../suite/rules240";
import study from "../suite/short240.json";
import { bj, fmt } from "../engine/format";
import { useApp } from "./ui";
const modes = ["A 吃单 / 吃单", "B 挂单 / 吃单", "C 挂单 / 挂单"];
const f = (n: number | null) => (n === null ? "待核" : fmt(n, 3));
export function ShortDesk({initial=0}:{initial?:number}) {
  const { accounts, pool, msg, eligible, failure } = useShort(),
    [index, pick] = useState(initial),
    x = accounts[index],
    a = x.trial;
  const [tab, view] = useState(0),
    app = useApp();
  return (
    <section className="study200 evidence short240">
      <header>
        <div>
          <small>EXECUTION LAB　/　USDT 永续　·　仅模拟</small>
          <h2>
            中短线模拟　
            <small>
              {accounts.filter((v) => v.on).length} / {accounts.length}{" "}
              运行　·　{msg}
            </small>
          </h2>
        </div>
        <div className="strategy-switch">
          {["挂单对照", "动态标的池", "历史检验"].map((t, i) => (
            <button key={t} aria-pressed={tab === i} onClick={() => view(i)}>
              {t}
            </button>
          ))}
          <button onClick={download}>导出短线账本</button>
        </div>
      </header>
      {tab === 2 ? (
        <article className="card block200">
          <h3>六标的开发样本 · 2026 年 7 月至 12 月 12 日</h3>
          <p>
            单位 bp / 笔。10 月起为历史复核，单边手续费 5、滑点
            2，压力两项翻倍。双边吃单，未还原盘口队列、动态选池或前向止损。仅
            BTC、ETH、NVDA、SOXL、SKHYNIX、SAMSUNG。M04 仅韩股配对。
          </p>
          <table>
            <thead>
              <tr>
                {[
                  "规则",
                  "总笔数",
                  "开发净均",
                  "复核笔数",
                  "复核净均",
                  "压力净均",
                ].map((v) => (
                  <th key={v}>{v}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ids.map((k) => {
                const v = study.find((z) => z.id === k);
                return (
                  <tr key={k}>
                    <td>
                      {k}　{spec[k][0]}
                    </td>
                    {v ? (
                      <>
                        <td>{v.n}</td>
                        <td>{f(v.train)}</td>
                        <td>{v.nTest}</td>
                        <td>{f(v.net)}</td>
                        <td>{f(v.stress)}</td>
                      </>
                    ) : (
                      <td colSpan={5}>
                        {k === "S02" ? "缺逐笔强平数据" : "缺持仓量历史"} ·
                        未测试
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </article>
      ) : tab === 1 ? (
        <article className="card block200">
          <h3>
            成交额候选 {pool.length}　·　盘口合格 {eligible.length}
          </h3>
          <p>
            启动后每五分钟扫描在交易的 USDT 永续。24 小时成交额至少 1000 万
            U，取前 30。价差不超过 6 bp，买卖一档各至少 1500
            U。每条规则选择排名最高且触发的一个标的。跌出排名仍管理已有仓位。
          </p>
          <table>
            <thead>
              <tr>
                <th>合约</th>
                <th>24h 成交额 U</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {pool.map((m) => (
                <tr key={m.symbol}>
                  <td>{m.symbol}</td>
                  <td>{fmt(m.volume, 0)}</td>
                  <td>{eligible.includes(m) ? "可观察" : "等待合格盘口"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </article>
      ) : (
        <>
          <div
            className="grid200"
            style={{ gridTemplateColumns: "repeat(3,1fr)" }}
          >
            {accounts.map((v, i) => (
              <button
                key={v.id}
                className="card"
                aria-pressed={index === i}
                onClick={() => pick(i)}
              >
                <small>
                  {v.id}　{v.on ? "● 运行" : "暂停"}　
                  {v.trial?.symbol || "空仓"}　·　{v.history.length} 轮
                </small>
                <strong>{spec[v.id][0]}</strong>
                <span>
                  {i < 3 ? "分段结果不一致" : "成本对照 · 历史复核亏损"}　·　
                  {hold(v.id) / 60000} 分钟
                </span>
              </button>
            ))}
          </div>
          <article className="card block200">
            <h3>
              {x.id}　{spec[x.id][0]}　·　第 {x.batch} 批　{a?.symbol}　
              {a ? (a.d > 0 ? "多" : "空") : ""}
            </h3>
            <div className="strategy-switch">
              <button
                className="btn pri"
                disabled={
                  !!failure || x.closing || (!x.on && app.settings.pauseNew)
                }
                onClick={() => control(x, "toggle")}
              >
                {x.on ? "暂停新仓" : "启动模拟"}
              </button>
              <button
                disabled={!a || x.closing}
                onClick={() => control(x, "close")}
              >
                三组模拟平仓
              </button>
              <button disabled={!!a} onClick={() => control(x, "reset")}>
                一键重置
              </button>
              <span>
                {app.settings.pauseNew ? "全局暂停新仓" : x.note}　
                {a ? "计划退出 " + bj(a.due).short : ""}
              </span>
            </div>
            <p>
              每 15 分钟收盘后约 1 分钟检查。同一信号三份独立账本，各限 500
              U。挂单按可见队列估计，30 秒后重挂一次。到期未平转吃单，亏损触及
              1.5% 优先吃单，跳空或深度不足可能超限。暂停新仓继续管理持仓。
            </p>
            <table>
              <thead>
                <tr>
                  {[
                    "执行方式",
                    "当前委托 / 持仓量",
                    "成交轮次",
                    "均等待秒",
                    "撤单",
                    "节省手续费 U",
                    "净额 U",
                    "较 A 差额 U",
                  ].map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {modes.map((m, i) => {
                  const l = a?.lanes[i],
                    rows = x.history.map((h) => h.rows[i]),
                    sum = rows.reduce((s, v) => s + (v.net || 0), 0),
                    base = x.history.reduce(
                      (s, h) => s + (h.rows[0].net || 0),
                      0,
                    ),
                    pending = rows.some((v) => v.net === null);
                  return (
                    <tr key={i}>
                      <td>{m}</td>
                      <td>
                        {l?.order
                          ? (l.order.buy ? "买 " : "卖 ") +
                            l.order.limit +
                            " · 前排 " +
                            fmt(l.order.ahead, 4)
                          : "—"}{" "}
                        / {l?.qty || 0}
                      </td>
                      <td>
                        {rows.filter((v) => v.filled > 0).length}/{rows.length}
                      </td>
                      <td>
                        {fmt(
                          rows.reduce((s, v) => s + v.wait, 0) /
                            Math.max(1, rows.length) /
                            1000,
                          1,
                        )}
                      </td>
                      <td>{rows.reduce((s, v) => s + v.cancels, 0)}</td>
                      <td>{f(rows.reduce((s, v) => s + v.saved, 0))}</td>
                      <td>{pending ? "待核" : f(sum)}</td>
                      <td>
                        {pending ||
                        x.history.some((h) => h.rows[0].net === null)
                          ? "待核"
                          : f(sum - base)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p>
              净额包含未成交机会（按 0
              计），缺资金费标待核。差额含错失、滑点与费用差异。成交后约一分钟价格变化按方向记录，负数不利。
            </p>
            <details>
              <summary>最近 30 轮信号与成交</summary>
              {x.history
                .slice(-30)
                .reverse()
                .map((h) => (
                  <div key={h.t}>
                    <h3>
                      {bj(h.t).short}　{h.symbol}
                    </h3>
                    {h.rows.map((v) => (
                      <p key={v.mode}>
                        {v.mode}　成交 {fmt(v.filled * 100, 1)}%　{v.reason}　净{" "}
                        {f(v.net)} U　费 {f(v.fee)}　滑点 {f(v.slip)}　资金费{" "}
                        {f(v.funding)}　价格变化{" "}
                        {v.adverse === null ? "—" : f(v.adverse)} bp
                      </p>
                    ))}
                  </div>
                ))}
            </details>
          </article>
        </>
      )}
    </section>
  );
}
