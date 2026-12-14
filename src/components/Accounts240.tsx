import { createContext, useContext } from "react";
import { useBook } from "./Forward";
import { useShort } from "../suite/watch240";
import { spec, hold } from "../suite/rules240";
import { fmt } from "../engine/format";
import { useApp } from "./ui";
import "./accounts240.css";
export const OpenAccount = createContext<
  (short: boolean, index: number) => void
>(() => {});
function amount(values: (number | null)[]) {
  if (values.some((n) => n === null)) return <b className="pending240">待核</b>;
  if (!values.length) return <b>—</b>;
  const n = values.reduce<number>((s, v) => s + (v ?? 0), 0);
  return (
    <b className={n > 0 ? "up" : n < 0 ? "down" : ""}>
      {n > 0 ? "+" : ""}
      {fmt(n, 3)}
    </b>
  );
}
export function Accounts240() {
  const open = useContext(OpenAccount),
    long = useBook().accounts,
    { accounts, eligible, pool, msg, failure } = useShort(),
    app = useApp();
  const running =
    long.filter((x) => x.run).length + accounts.filter((x) => x.on).length;
  const held =
    long.filter((x) => x.pos).length +
    accounts.filter((x) => x.trial?.lanes.some((v) => v.qty > 0)).length;
  const orders = accounts.reduce(
    (s, a) => s + (a.trial?.lanes.filter((l) => l.order).length || 0),
    0,
  );
  const status = (on: boolean, closing: boolean, has: boolean) =>
    closing
      ? "退出中"
      : on
        ? app.settings.pauseNew
          ? "暂停新仓"
          : "监测中"
        : has
          ? "停止新仓"
          : "未启动";
  return (
    <section className="accounts240">
      <div className="top240">
        <h3>策略总览</h3>
        <span>
          已启动{" "}
          <b>
            {running} / {long.length + accounts.length}
          </b>
        </span>
        <span>
          有仓策略 <b>{held}</b>
        </span>
        <span>
          挂单 <b>{orders}</b>
        </span>
        <span>
          盘口合格{" "}
          <b>
            {eligible.length} / {pool.length}
          </b>
        </span>
        <small>短线 · {msg}</small>
      </div>
      <div className="tiles240">
        {long.map((a, i) => (
          <button
            key={a.symbol}
            className="card"
            data-on={a.run}
            onClick={() => open(false, i)}
          >
            <span>
              <em>长线</em>
              <strong>{a.symbol.slice(0, 3)} 十四日趋势</strong>
              <small>
                {a.closing
                  ? "退出中"
                  : a.pos && !a.run
                    ? "持仓暂停"
                    : status(a.run, false, !!a.pos)}
              </small>
            </span>
            <span>
              {a.symbol}　{a.pos ? (a.pos.side > 0 ? "持多" : "持空") : "空仓"}
              　·　第 {a.batch} 批　·　{a.trades.length} 笔
            </span>
            <span>已结算净额 U　{amount(a.trades.map((t) => t.net))}</span>
          </button>
        ))}
        {accounts.map((x, i) => {
          const a = x.trial,
            has = !!a?.lanes.some((l) => l.qty > 0);
          return (
            <button
              key={x.id}
              className="card"
              data-on={x.on}
              onClick={() => open(true, i)}
            >
              <span>
                <em>{x.id}</em>
                <strong>{spec[x.id][0]}</strong>
                <small>{failure ? "锁定" : status(x.on, x.closing, has)}</small>
              </span>
              <span>
                {a
                  ? a.symbol +
                    " " +
                    (a.d > 0 ? "多" : "空") +
                    " · " +
                    a.lanes.filter((l) => l.qty > 0).length +
                    " 组持仓 · " +
                    a.lanes.filter((l) => l.order).length +
                    " 挂单"
                  : (x.on ? "等待信号" : "空仓") +
                    " · " +
                    hold(x.id) / 60000 +
                    " 分钟"}
                　·　{x.history.length} 轮
              </span>
              <span className="nets240">
                {["A", "B", "C"].map((v, k) => (
                  <span key={v}>
                    {v} {amount(x.history.map((h) => h.rows[k].net))}
                  </span>
                ))}
              </span>
            </button>
          );
        })}
      </div>
      <div className="hint240">
        本批已结算净额（USDT）　A 吃 / 吃　 B 挂 / 吃　 C 挂 / 挂　
        ·　各组独立，不合计　 ·　点击卡片查看策略
      </div>
    </section>
  );
}
