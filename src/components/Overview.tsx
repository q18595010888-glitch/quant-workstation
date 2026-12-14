import {Accounts240} from './Accounts240'
import {useShort} from '../suite/watch240'
import {useBook} from './Forward'
import { desktop } from "../engine/market";
import { code, rules } from "../suite/rules";
import type { Position as SimPosition } from "../suite/account";
import type { Quote } from "../research/core";
type RemotePositions = {
  current: boolean;
  quotes: Quote[];
  snapshot?: {
    now: number;
    trials: Position[][];
    accounts: { revision: number; positions: SimPosition[] }[];
  };
};
import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_POSITION_COLUMNS,
  POSITION_COLUMN_IDS,
  POSITION_COLUMN_LABEL,
  columnLocked,
  sanitizePositionColumns,
  type PositionColumnId,
} from "../engine/columns";
import { bjMidnight, fmt, priceDigits, bj } from "../engine/format";
import { RISK, sameDirectionCorrelated, singleTradeCap } from "../engine/risk";
import { strategyById } from "../engine/strategies";
import type { Position } from "../engine/types";
import {
  accountEquity,
  candlesOf,
  changePct,
  corrOf,
  lastPrice,
  markPrice,
  positionUpnl,
  setChartSymbol,
  specOf,
  updateSettings,
} from "../state/store";
import { LineChart } from "./charts";
import { Amount } from "./Amount";
import { Money, Pct, Seg, Sym, WatchSpark, useApp } from "./ui";

const RANGES = [
  { id: "24h" as const, label: "今日" },
  { id: "7d" as const, label: "7 天" },
  { id: "30d" as const, label: "30 天" },
  { id: "all" as const, label: "全部" },
];

export function Overview() {
  const app = useApp();
  const [still, setStill] = useState(
    () => localStorage.getItem("overview.still") === "1",
  );
  const [other, setOther] = useState<RemotePositions>();
  useEffect(() => {
    const lab = desktop()?.lab;
    if (!lab) return;
    let alive = true,
      timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const value = await lab!({ action: "positions" });
        if (alive) setOther(value);
      } catch {
        if (alive) setOther(undefined);
      } finally {
        if (alive) timer = setTimeout(poll, 1000);
      }
    }
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);
  const snap = other?.snapshot;
  const rows = (snap?.trials ?? []).flatMap((ps, j) =>
    ps.map((p) => ({
      source: "研究 " + (j ? "B" : "A"),
      symbol: p.symbol,
      name:
        strategyById(p.strategyId || "")?.name || p.strategyId || "研究对照",
      side: p.side === "long" ? 1 : -1,
      entry: p.entry,
      qty: p.qty,
      lev: p.leverage,
      opened: p.openedAt,
      fund: p.funding,
      margin: p.margin,
      stop: p.stop,
      target: p.target,
    })),
  );
  for (const [j, a] of (snap?.accounts ?? []).entries())
    for (const p of a.positions)
      rows.push({
        source: code(j) + " #" + a.revision,
        name: rules[j][0],
        symbol: p.symbol,
        side: p.s,
        entry: p.entry,
        qty: p.qty,
        lev: p.lev,
        opened: p.opened,
        fund: p.fund,
        margin: (p.qty * p.entry) / p.lev,
        stop: p.entry - p.s * 2 * p.scale,
        target: p.entry + p.s * 2 * p.scale,
      });
  const forward=useBook().accounts
 for(const a of forward)if(a.pos)rows.push({source:'长期模拟 #'+a.batch,name:'十四日趋势',symbol:a.symbol,side:a.pos.side,entry:a.pos.p,qty:a.pos.qty,lev:1,opened:a.pos.time,fund:0,margin:500,stop:0,target:0})
  const shorts=useShort()
 for(const x of shorts.accounts)if(x.trial)for(const l of x.trial.lanes)if(l.qty>0){
 const t=x.trial,p=l.value/l.filled
 rows.push({source:'短线 '+x.id+' '+l.mode,name:x.id+' · '+l.mode,symbol:t.symbol,side:t.d,entry:p,qty:l.qty,lev:1,opened:l.fills[0].t,fund:0,margin:p*l.qty,stop:p*(1-t.d*.015),target:0})}
  const total = app.account.positions.length + rows.length;
  const equity = accountEquity();
  const start = app.account.equity[0]?.v || equity;
  const day0 = bjMidnight(app.clock);
  const realized = app.account.trades
    .filter((t) => t.closedAt >= day0)
    .reduce((s, t) => s + t.pnl, 0);
  const closedToday = app.account.trades.filter(
    (t) => t.closedAt >= day0,
  ).length;
  const upnl = app.account.positions.reduce(
    (s, p) => s + positionUpnl(p.symbol, p.id),
    0,
  );
  const margin = app.account.positions.reduce((s, p) => s + p.margin, 0);
  const planned = app.account.positions.reduce((s, p) => s + p.plannedLoss, 0);
  const maxOne = app.account.positions.reduce(
    (m, p) => Math.max(m, p.plannedLoss),
    0,
  );
  let corrSum = 0;
  for (const p of app.account.positions) {
    const peers = app.account.positions.filter(
      (o) =>
        o.symbol !== p.symbol &&
        sameDirectionCorrelated(p.symbol, o.symbol, p.side, o.side, corrOf),
    );
    if (!peers.length) continue;
    corrSum = Math.max(
      corrSum,
      p.plannedLoss + peers.reduce((s, o) => s + o.plannedLoss, 0),
    );
  }
  const hyn = corrOf("SKHYNIXUSDT", "SAMSUNGUSDT");
  const btcEth = corrOf("BTCUSDT", "ETHUSDT");
  const span =
    app.settings.overviewRange === "24h"
      ? 86_400_000
      : app.settings.overviewRange === "7d"
        ? 7 * 86_400_000
        : app.settings.overviewRange === "30d"
          ? 30 * 86_400_000
          : Infinity;
  const curve = app.account.equity.filter((p) => app.clock - p.t <= span);
  const series = curve.length >= 2 ? curve.map((p) => p.v) : [start, equity];
  const buckets = Array.from(
    { length: 144 },
    () => [] as typeof app.account.trades,
  );
  for (const trade of app.account.trades)
    buckets[Math.floor((trade.closedAt - day0) / 600000)]?.push(trade);
  const columns = sanitizePositionColumns(app.settings.positionColumns);
  const cap = singleTradeCap(equity);
  const bars = [
    ["单笔计划亏损", maxOne, cap, maxOne / cap > 0.9],
    [
      "同向相关合计",
      corrSum,
      cap * RISK.corrMultiple,
      corrSum / (cap * RISK.corrMultiple) > 0.9,
    ],
    ["全部计划亏损", planned, cap * 4, false],
  ] as const;

  return (
    <section className={still ? "screen home72 still" : "screen home72"}>
      <div className="pagehead">
        <div>
          <h2>
            总览　
            <button
              className="btn" style={{marginLeft:12}}
              aria-pressed={still}
              onClick={() => {
                setStill(!still);
                localStorage.setItem("overview.still", still ? "0" : "1");
              }}
            >
              {still ? "恢复动效" : "减少动效"}
            </button>
          </h2>
          <p>
            {app.account.example
              ? "示例账本 · 开仓价来自预览稿，浮动盈亏按当前公开价估算"
              : "模拟账户 · 今日从 00:00（北京时间）起算"}
          </p>
        </div>
        <div className="spacer" />
        <Seg
          value={app.settings.overviewRange}
          options={RANGES}
          onChange={(overviewRange) => updateSettings({ overviewRange })}
        />
        <button
          className="btn danger"
          onClick={() => updateSettings({ pauseNew: !app.settings.pauseNew })}
        >
          {app.settings.pauseNew ? "已暂停开新仓" : "暂停开新仓"}
        </button>
      </div>
      <Accounts240/>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1.35fr 1fr 1fr 1fr 1.25fr",
          gap: 12,
        }}
      >
        <div className="card pad">
          <div className="lbl">手动账本权益（USDT）</div>
          <Amount still={still} value={equity} />
          <div style={{ marginTop: 8 }}>
            <span className={`pill ${equity===start?"":equity > start ? "up" : "down"}`}>
              {equity===start?"":equity > start ? "▲ +" : "▼ −"}
              {fmt(Math.abs(equity - start), 2)} ·{" "}
              {start ? (((equity - start) / start) * 100).toFixed(2) : "0.00"}%
            </span>{" "}
            <span className="dim" style={{ fontSize: 11.5 }}>
              较初始
            </span>
          </div>
        </div>
        <div className="card pad">
          <div className="lbl">今日已实现净盈亏</div>
          <Amount still={still} value={realized} sign />
          <div className="dim" style={{ marginTop: 8, fontSize: 11.5 }}>
            已扣手续费与资金费 · {closedToday} 笔平仓
          </div>
        </div>
        <div className="card pad">
          <div className="lbl">当前浮盈 / 浮亏</div>
          <Amount still={still} value={upnl} sign />
          <div className="dim" style={{ marginTop: 8, fontSize: 11.5 }}>
            多单按买一、空单按卖一估算
          </div>
        </div>
        <div className="card pad">
          <div className="lbl">可用余额</div>
          <Amount still={still} value={Math.max(0, equity - margin)} />
          <div className="dim" style={{ marginTop: 8, fontSize: 11.5 }}>
            占用保证金 {fmt(margin, 2)}
          </div>
        </div>
        <div className="card pad">
          <div className="lbl">全部模拟持仓</div>
          <div className="big num">
            {total}
          </div>
          <div className="dim" style={{ marginTop: 8, fontSize: 11.5 }}>
            手动账本 {app.account.positions.length} · 独立账户{" "}
            {rows.length}
          </div>
        </div>
      </div>
      <div className="events72">
        {(["SCAN", "SIGNAL", "ORDER", "RISK"] as const).map((tag, i) => {
          const line = app.logs.find((x) => x.tag === tag);
          return (
            <div key={tag} className="card stage150" title={line?.text}>
              <b>
                0{i + 1}　{["扫描", "信号", "模拟委托", "风控"][i]}
              </b>
              <span
                key={line?.id}
                className={line && app.source==="live" && app.clock>=line.t && app.clock-line.t<5000 && line.id === app.logs[0]?.id ? "fresh" : ""}
              >
                {line ? bj(line.t).short + " · " + line.text : "暂无记录"}
              </span>
            </div>
          );
        })}
      </div>
      <div
        className="panes150"
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 372px",
          gap: 12,
          flex: 1,
          minHeight: 0,
        }}
      >
        <div
          style={{
            display: "grid",
            gridTemplateRows: "minmax(0,1.15fr) minmax(0,1fr)",
            gap: 12,
            minHeight: 0,
          }}
        >
          <div
            className="card"
            style={{ display: "flex", flexDirection: "column", minHeight: 0 }}
          >
            <div
              className="pad"
              style={{
                display: "flex",
                alignItems: "center",
                paddingBottom: 6,
              }}
            >
              <h3 style={{ flex: 1 }}>手动账本权益曲线</h3>
              <Seg
                value={
                  app.settings.overviewRange === "24h"
                    ? "24h"
                    : app.settings.overviewRange
                }
                options={[
                  { id: "24h", label: "24 小时" },
                  { id: "7d", label: "7 天" },
                  { id: "30d", label: "30 天" },
                ]}
                onChange={(overviewRange) => updateSettings({ overviewRange })}
              />
            </div>
            <div style={{ flex: 1, minHeight: 0, padding: "0 8px 8px 14px" }}>
              <LineChart
                series={[
                  {
                    v: series,
                    c: "var(--acc)",
                    w: 1.8,
                    fill: "rgba(217,178,111,.22)",
                  },
                ]}
                format={(v) => fmt(v, 0)}
              />
            </div>
          </div>
          <div
            className="card"
            style={{
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
              overflow: "hidden",
            }}
          >
            <div
              className="pad"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                paddingBottom: 4,
              }}
            >
              <h3 style={{ flex: 1 }}>全部持仓 · {total}</h3>
              <span className="dim">
                {!snap
                  ? "长期模拟已列入 · 旧账本未同步"
                  : other?.current
                    ? "独立账户分列 · 上方资金仅手动账本"
                    : "独立账户快照 " + bj(snap.now).short + " · 待校时或停采"}
              </span>
              <ColumnPicker columns={columns} />
            </div>
            <div className="tablewrap">
              <table>
                <thead>
                  <tr>
                    <th>账户</th>
                    {columns.map((id) => (
                      <th
                        key={id}
                        title={
                          id === "liq"
                            ? "模拟估算：全仓模式暂不估算强平价。"
                            : undefined
                        }
                      >
                        {POSITION_COLUMN_LABEL[id]}
                        {id === "liq" ? <span className="dim"> 估</span> : null}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p, k) => {
                    const q = other?.quotes.find((q) => q.symbol === p.symbol);
                    const age = q && snap ? snap.now - q.event : Infinity;
                    const live=shorts.quotes.get(p.symbol);const mark = p.source.startsWith("短线")?(live&&shorts.healthy&&shorts.now-live.t<3000?(p.side>0?live.b:live.a):undefined):
                      other?.current && q?.calibrated && age >= 0 && age < 3000
                        ? p.side > 0
                          ? q.bid
                          : q.ask
                        : undefined;
                    const fields: Partial<
                      Record<PositionColumnId, string | number>
                    > = {
                      symbol: p.symbol,
                      strategy: p.name,
                      side: p.side > 0 ? "多" : "空",
                      qty: p.qty,
                      entry: p.entry,
                      leverage: p.lev + "x",
                      mark: mark ?? "—",
                      margin: fmt(p.margin, 2),
                      upnl: mark
                        ? fmt((mark - p.entry) * p.side * p.qty, 4)
                        : "—",
                      notional: mark ? fmt(p.qty * mark, 2) : "—",
                      funding: /^(长期|短线)/.test(p.source)?"—":fmt(p.fund, 4),
                      opened: bj(p.opened).short,
                      stop: p.source.startsWith("长期")?"—":fmt(p.stop, 6),
                      target: /^(长期|短线)/.test(p.source)?"—":fmt(p.target, 6),
                    };
                    return (
                      <tr key={p.source + k}>
                        <td title={p.name}>{p.source}</td>
                        {columns.map((id) => (
                          <td key={id}>{fields[id] ?? "—"}</td>
                        ))}
                      </tr>
                    );
                  })}
                  {total === 0 ? (
                    <tr>
                      <td colSpan={columns.length + 1} className="empty">
                        {snap
                          ? "当前已读取的账户暂无持仓"
                          : "暂无已知持仓 · 旧账本未同步"}
                      </td>
                    </tr>
                  ) : (
                    app.account.positions.map((p) => (
                      <tr
                        key={p.id}
                        onClick={() => setChartSymbol(p.symbol)}
                        style={{ cursor: "pointer" }}
                      >
                        <td>手动账本</td>
                        {columns.map((id) => (
                          <td key={id}>{positionCell(id, p)}</td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateRows: "auto minmax(0,1fr)",
            gap: 12,
            minHeight: 0,
          }}
        >
          <div className="card pad">
            <h3>
              手动账本风险占用 <span className="r">按计划止损计</span>
            </h3>
            {bars.map(([name, used, cap, hot]) => (
              <div key={name} style={{ marginTop: 13 }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 12,
                    marginBottom: 6,
                  }}
                >
                  <span className="mut">{name}</span>
                  <span className="num">
                    <b>{used.toFixed(1)} U</b>{" "}
                    <span className="dim">/ {cap} U</span>
                  </span>
                </div>
                <div className="bar">
                  <i
                    className={hot ? "hot" : ""}
                    style={{ width: `${Math.min(100, (used / cap) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
            <div className="note">
              海力士与三星近 160 小时相关性{" "}
              {hyn == null ? "样本不足" : hyn.toFixed(2)}，BTC 与 ETH{" "}
              {btcEth == null ? "样本不足" : btcEth.toFixed(2)}
              。同向相关仓位的计划亏损合并，合计不超过单笔的 2
              倍。单笔默认是权益的 0.5%。
            </div>
          </div>
          <div
            className="card"
            style={{
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
              overflow: "hidden",
            }}
          >
            <div className="pad" style={{ paddingBottom: 6 }}>
              <h3>
                自选合约 <span className="r">24 小时</span>
              </h3>
            </div>
            <div className="scroll">
              {app.watch.map((s) => (
                <button
                  key={s}
                  className="rowbtn"
                  onClick={() => setChartSymbol(s)}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 84px 92px",
                  }}
                >
                  <Sym symbol={s} />
                  <WatchSpark symbol={s} />
                  <div style={{ textAlign: "right" }} className="num">
                    <div>{lastPrice(s) ? fmt(lastPrice(s), 2) : "—"}</div>
                    <div style={{ fontSize: 11.5 }}>
                      {candlesOf(s, "1h").length ? (
                        <Pct value={changePct(s)} />
                      ) : (
                        <span className="dim">无快照</span>
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="history150">
        <article className="card pad">
          <h3>
            今日平仓活动 <span className="r">北京时间 · 每格 10 分钟</span>
          </h3>
          <div className="heat150">
            {Array.from({ length: 144 }, (_, i) => {
              const t = day0 + i * 600000;
              const bucket = buckets[i];
              const net = bucket.reduce((s, x) => s + x.pnl, 0);
              return (
                <i
                  key={t}
                  className={
                    bucket.length
                      ? net > 0
                        ? "gain"
                        : net < 0
                          ? "negative"
                          : "flat"
                      : t > app.clock
                        ? "later"
                        : ""
                  }
                  title={
                    bj(t).short +
                    " · " +
                    bucket.length +
                    " 笔 · " +
                    fmt(net, 2) +
                    " U"
                  }
                />
              );
            })}
          </div>
          <small>00:00　　　　　　　　　12:00　　　　　　　　　24:00</small>
        </article>
        <article className="card pad">
          <h3>
            手动账本活动 <span className="r">最近 6 条</span>
          </h3>
          {app.logs.length === 0 ? (
            <p>暂无活动</p>
          ) : (
            app.logs.slice(0, 6).map((l) => (
              <div key={l.id} className="event150" title={l.text}>
                <time>{bj(l.t).short}</time>　<b>{l.tag}</b>　{l.text}
              </div>
            ))
          )}
        </article>
      </div>
    </section>
  );
}

function ColumnPicker({ columns }: { columns: PositionColumnId[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const custom = columns.join() !== DEFAULT_POSITION_COLUMNS.join();
  const toggle = (id: PositionColumnId) => {
    if (columnLocked(id)) return;
    const next = columns.includes(id)
      ? columns.filter((item) => item !== id)
      : [...columns, id];
    updateSettings({ positionColumns: sanitizePositionColumns(next) });
  };
  return (
    <div className="colbox" ref={box}>
      <button
        type="button"
        className={`chip ${open || custom ? "on" : ""}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        列{custom ? ` ${columns.length}` : ""}
      </button>
      {open ? (
        <div className="colpop" role="dialog" aria-label="选择持仓列">
          <div className="colpop-head">
            <b>显示的列</b>
            <button
              type="button"
              className="ghost"
              onClick={() =>
                updateSettings({
                  positionColumns: [...DEFAULT_POSITION_COLUMNS],
                })
              }
            >
              恢复默认
            </button>
          </div>
          <div className="colgrid">
            {POSITION_COLUMN_IDS.map((id) => (
              <label key={id} className="colpick">
                <input
                  type="checkbox"
                  checked={columns.includes(id)}
                  disabled={columnLocked(id)}
                  onChange={() => toggle(id)}
                />
                <span>
                  {POSITION_COLUMN_LABEL[id]}
                  {id === "liq" ? " · 估" : ""}
                </span>
              </label>
            ))}
          </div>
          <p className="dim">
            全仓模拟共享账户权益，未模拟维持保证金与强平。保证金占比按单仓占用除以账户权益计算。
          </p>
        </div>
      ) : null}
    </div>
  );
}

function positionCell(id: PositionColumnId, pos: Position) {
  const mark = markPrice(pos.symbol, pos.side);
  const upnl = positionUpnl(pos.symbol, pos.id);
  const digits = priceDigits(specOf(pos.symbol));
  if (id === "symbol") return <Sym symbol={pos.symbol} />;
  if (id === "strategy")
    return (
      <span className="mut">
        {pos.example
          ? "示例"
          : strategyById(pos.strategyId || "")?.name ||
            pos.strategyId ||
            "手动"}
      </span>
    );
  if (id === "side")
    return (
      <span className={`side-tag ${pos.side === "long" ? "long" : "short"}`}>
        {pos.side === "long" ? "多" : "空"}
      </span>
    );
  if (id === "leverage")
    return <span className="num">{pos.leverage}x 全仓</span>;
  if (id === "qty")
    return <span className="num">{fmt(pos.qty, pos.qty >= 1 ? 3 : 4)}</span>;
  if (id === "entry")
    return <span className="num">{fmt(pos.entry, digits)}</span>;
  if (id === "mark")
    return <span className="num">{mark ? fmt(mark, digits) : "—"}</span>;
  if (id === "notional")
    return <span className="num">{mark ? fmt(pos.qty * mark, 2) : "—"}</span>;
  if (id === "margin") return <span className="num">{fmt(pos.margin, 2)}</span>;
  if (id === "marginRatio") {
    const equity = accountEquity();
    const ratio = equity > 0 ? pos.margin / equity : null;
    return (
      <span className="num">
        {ratio == null ? "—" : `${(ratio * 100).toFixed(1)}%`}
      </span>
    );
  }
  if (id === "stop")
    return <span className="num">{fmt(pos.stop, digits)}</span>;
  if (id === "target")
    return <span className="num">{fmt(pos.target, digits)}</span>;
  if (id === "liq" || id === "liqDist")
    return <span title="全仓模拟未估算强平">—</span>;
  if (id === "planned")
    return <span className="num">{pos.plannedLoss.toFixed(1)} U</span>;
  if (id === "upnl") return <Money value={upnl} />;
  if (id === "funding") return <Money value={pos.funding} />;
  return <span className="mut">{bj(pos.openedAt).short}</span>;
}

