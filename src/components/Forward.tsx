import { migrate } from "../suite/import240";
import { useSyncExternalStore, useState } from "react";
import {
  marketGet,
  fetchKlines,
  fetchFunding,
  parseDepth,
} from "../engine/market";
import { getState, lastPrice } from "../state/store";
import {
  applyQuote,
  forwardNames,
  fresh,
  isDue,
  sealed,
  signal,
  type Forward,
  DAY,
  HOUR,
} from "../suite/forward200";
import { useApp } from "./ui";
import { bj, fmt } from "../engine/format";
import { LineChart } from "./charts";
const key = "shadow.240.v1";
type Book = { accounts: Forward[]; history: Forward[] };
let error = "";
function read(): Book {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const x = JSON.parse(raw) as Book;
      if (
        !Array.isArray(x.history) ||
        !forwardNames.every(
          (s, i) =>
            x.accounts[i].symbol === s && Array.isArray(x.accounts[i].trades),
        )
      )
        throw Error();
      return x;
    }
  } catch {
    error = "模拟账本读取失败，禁止覆盖";
  }
  return { accounts: forwardNames.map((s) => fresh(s)), history: [] };
}
let book = read();
const listeners = new Set<() => void>();
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
export function useBook() {
  return useSyncExternalStore(subscribe, () => book);
}
function save(i: number, a: Forward, archive = false) {
  if (error) return;
  const next = {
    accounts: book.accounts.map((v, j) => (j === i ? a : v)),
    history: archive ? [book.accounts[i], ...book.history] : book.history,
  };
  try {
    localStorage.setItem(key, JSON.stringify(next));
    book = next;
  } catch {
    error = "模拟账本写入失败，已停止更新";
    book = { ...book };
  }
  listeners.forEach((fn) => fn());
}
const active = new Set<number>();
async function tick(i: number) {
  const old = book.accounts[i];
  if (error || active.has(i) || (!old.run && !old.closing)) return;
  active.add(i);
  const a = structuredClone(old);
  try {
    if (sealed(Date.now())) throw Error("封存期暂停研究");
    const { data } = await marketGet("/fapi/v1/time");
    const now = Number((data as { serverTime: number }).serverTime);
    if (
      !Number.isSafeInteger(now) ||
      Math.abs(now - Date.now()) > 60000 ||
      sealed(now)
    )
      throw Error("校时异常或封存期");
    const offset = now - Date.now();
    if (!isDue(a, now)) {
      const base = Math.floor(now / DAY) * DAY;
      const next =
        base + HOUR + (now >= base + HOUR + 300000 || a.day >= base ? DAY : 0);
      a.note = "监测中 · 下次检查 " + bj(next).short + " 北京时间";
      if (a.note !== old.note && book.accounts[i] === old) save(i, a);
      return;
    }
    const side = a.closing
      ? 0
      : signal(await fetchKlines(a.symbol, "1d", 16), now);
    const fees =
      a.pos && a.pos.side !== side
        ? await fetchFunding(a.symbol, a.pos.time + 1, now).catch(() => [])
        : [];
    const raw = (
      await marketGet("/fapi/v1/depth?symbol=" + a.symbol + "&limit=5")
    ).data;
    const q = parseDepth(raw),
      t = Date.now() + offset;
    if (
      !(raw as { T?: number }).T ||
      q.ts < now ||
      t - q.ts > 3000 ||
      q.ts > t + 500 ||
      !q.asks.length ||
      !q.bids.length
    )
      throw Error("报价过期");
    if (book.accounts[i] !== old) return;
    const quantity = (a.pos ? a.pos.side < 0 : side > 0)
      ? q.asks[0].qty
      : q.bids[0].qty;
    if (!Number.isFinite(quantity)) throw Error("深度异常");
    applyQuote(
      a,
      t,
      side,
      q.bids[0].price,
      q.asks[0].price,
      quantity,
      fees,
      getState().settings.pauseNew,
    );
    save(i, a);
  } catch (e) {
    a.note = "等待重试 · " + String(e).slice(0, 110);
    if (book.accounts[i] === old && old.note !== a.note) save(i, a);
  } finally {
    active.delete(i);
  }
}
export function monitor() {
  const run = () => {
    if (getState().ready) book.accounts.forEach((_, i) => void tick(i));
  };
  const id = setInterval(run, 30000);
  return () => clearInterval(id);
}
export function ForwardDesk({initial=0}:{initial?:number}) {
  const app = useApp(),
    { accounts, history } = useBook(),
    [i, pick] = useState(initial),
    a = accounts[i];
  const [notice, notify] = useState("");
  const importFile = async (file: File) => {
    try {
      if (file.size > 5e6 || error) throw Error("文件过大或存储异常");
      const next = migrate(await file.text(), book);
      localStorage.setItem(key, JSON.stringify(next));
      book = next;
      listeners.forEach((fn) => fn());
      notify("导入成功，持仓已保留。请分别启动监测。");
    } catch (e) {
      notify(String(e));
    }
  };
  const update = (patch: Partial<Forward>) => {
    save(i, { ...a, ...patch });
    void tick(i);
  };
  const path = [0];
  for (const t of a.trades) if (t.net !== null) path.push(path.at(-1)! + t.net);
  const missing = a.trades.length - path.length + 1;
  const price = app.source === "live" ? lastPrice(a.symbol) : 0;
  const items = history.filter((h) => h.symbol === a.symbol);
  const blocked = app.settings.pauseNew || !!error || sealed(app.clock);
  return (
    <section className="evidence study200">
      <header>
        <div>
          <small>FORWARD TEST　/　独立模拟　·　北京时间</small>
          <h2>
            策略中心　<small>未通过独立验证 · 不下实盘</small>
          </h2>
        </div>
        <b>
          {accounts.filter((x) => x.run).length} / {accounts.length} 监测中
        </b>
      </header>
      <div className="strategy-switch">
        <label className="btn">
          导入旧版长期账本
          <input
            hidden
            type="file"
            accept=".json"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              if (file) void importFile(file);
              e.currentTarget.value = "";
            }}
          />
        </label>
        <small>{notice || "仅限空白长期账本 · 导入后手动启动"}</small>
      </div>
      <div className="forward200">
        {accounts.map((x, j) => (
          <button
            key={j}
            className="card"
            aria-pressed={i === j}
            onClick={() => pick(j)}
          >
            <small>
              {x.run ? "● 监测中" : x.closing ? "等待退出" : "观察"}　·　批次{" "}
              {x.batch}
            </small>
            <strong>{x.symbol.slice(0, 3)}　十四日趋势</strong>
            <span>
              {x.pos ? (x.pos.side === 1 ? "持多" : "持空") : "空仓"}　·　完成{" "}
              {x.trades.length} 笔
            </span>
          </button>
        ))}
      </div>
      <article className="block200 card">
        <h3>{a.symbol}　·　内置规则 2.0</h3>
        <p>
          每日 09:00 用已结束的 14 个 UTC
          日涨跌决定多空，同方向持有，反向退出并换向。仅使用随后 5
          分钟内的新盘口，错过不补成交。每笔模拟名义 500 U，单边吃单 5 bp、滑点
          2 bp。不同账户独立，不合计。
        </p>
        <div className="strategy-switch">
          <button
            className="btn pri"
            disabled={a.closing || !!error || (!a.run && blocked)}
            onClick={() =>
              update({
                run: !a.run,
                started: a.started || Date.now(),
                note: a.run
                  ? "已暂停自动处理，持仓保留"
                  : "启动中 · 等待公开行情",
              })
            }
          >
            {a.run ? "暂停模拟" : "启动模拟"}
          </button>
          <button
            disabled={!a.pos || a.closing || !!error}
            onClick={() =>
              update({ closing: true, run: false, note: "等待新盘口退出" })
            }
          >
            本策略模拟平仓
          </button>
          <button
            data-reset
            disabled={!!a.pos || a.closing || !!error}
            onClick={() => save(i, fresh(a.symbol, a.batch + 1), true)}
          >
            一键重置
          </button>
          <span>
            {error ||
              (sealed(app.clock)
                ? "封存期暂停"
                : app.settings.pauseNew
                  ? "全局暂停新仓 · 请在总览解除"
                  : a.note)}
          </span>
        </div>
        <small>
          {a.pos
            ? "有持仓时禁止重置，暂停模拟会保留仓位并停止自动处理。"
            : "重置仅归档本策略当前批次，清零模拟结果并停止监测。"}
          　两条候选全期压力均值为正，区间均跨零。
        </small>
        <h3>
          本批次已结算净损益　{missing ? "待核对" : fmt(path.at(-1)!, 4) + " U"}
          　<small>资金费缺失 {missing} 笔</small>
        </h3>
        {path.length > 1 && !missing && (
          <div style={{ height: 140 }}>
            <LineChart series={[{ v: path, c: "#f5be67" }]} />
          </div>
        )}
        {a.pos && (
          <p>
            持仓　{a.pos.side > 0 ? "多" : "空"}　{bj(a.pos.time).short}　入价{" "}
            {a.pos.p}　数量 {fmt(a.pos.qty, 6)}　参考浮动{" "}
            {price
              ? fmt((price - a.pos.p) * a.pos.qty * a.pos.side, 4) + " U"
              : "—"}
            （未扣成本）
          </p>
        )}
        <h3>模拟成交 · USDT</h3>
        {!a.trades.length ? (
          <p>尚未平仓。启动后不会补造历史交易。</p>
        ) : (
          <table>
            <thead>
              <tr>
                {[
                  "进场",
                  "退出",
                  "方向",
                  "进出价",
                  "毛额",
                  "费滑",
                  "资金费",
                  "净额",
                  "原因",
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {a.trades
                .slice()
                .reverse()
                .map((t) => (
                  <tr key={t.time}>
                    <td>{bj(t.time).short}</td>
                    <td>{bj(t.end).short}</td>
                    <td>{t.side > 0 ? "多" : "空"}</td>
                    <td>
                      {t.p} / {t.price}
                    </td>
                    <td>{fmt(t.gross, 4)}</td>
                    <td>{fmt(t.fee + t.slip, 4)}</td>
                    <td>{t.funding === null ? "缺失" : fmt(t.funding, 4)}</td>
                    <td>{t.net === null ? "待核" : fmt(t.net, 4)}</td>
                    <td>{t.reason}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
        <button
          className="btn"
          onClick={() => {
            const url = URL.createObjectURL(
              new Blob(
                [
                  JSON.stringify(
                    { version: "2.4.0", accounts, history },
                    null,
                    2,
                  ),
                ],
                { type: "application/json" },
              ),
            );
            const link = document.createElement("a");
            link.href = url;
            link.download = "forward-240-" + Date.now() + ".json";
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
          }}
        >
          导出全部长期模拟账本
        </button>
        <details>
          <summary>本版本已归档批次 · {items.length}</summary>
          {items.map((x) => (
            <details key={x.batch}>
              <summary>
                批次 {x.batch} · {x.trades.length} 笔
              </summary>
              {x.trades.map((t) => (
                <p key={t.time}>
                  {bj(t.time).short} → {bj(t.end).short}　{t.p} → {t.price}　净{" "}
                  {t.net ?? "待核"} U
                </p>
              ))}
            </details>
          ))}
        </details>
      </article>
    </section>
  );
}
