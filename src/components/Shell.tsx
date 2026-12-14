import { OpenAccount } from "./Accounts240";
import { ForwardDesk } from "./Forward";
import { ShortDesk } from "./ShortDesk";
import { Study230 } from "./Study230";
import "../study230.css";
import { Sessions } from "./Sessions";
import { StrategySuite } from "./StrategySuite";
import { TradeDesk } from "./TradeDesk";
import { Discovery } from "./Discovery";
import { Evidence } from "./Evidence";
import { useState } from "react";
import { LongResearch } from "./LongResearch";
import type { ReactNode } from "react";
import { bj } from "../engine/format";
import { desktop } from "../engine/market";
import { networkInfo, setDesk, setView } from "../state/store";
import { LiveDesk } from "./LiveDesk";
import type { ViewId } from "../engine/types";
import { useApp } from "./ui";

const NAV: { id: ViewId; label: string; paths: string }[] = [
  {
    id: "overview",
    label: "总览",
    paths: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10"/>',
  },
  {
    id: "chart",
    label: "行情",
    paths:
      '<path d="M4 19V5"/><path d="M4 19h16"/><path d="M8 15V9"/><path d="M12 17V7"/><path d="M16 13v-3"/>',
  },
  {
    id: "research",
    label: "研究中心",
    paths:
      '<path d="M12 12L20 6M12 3a9 9 0 1 0 9 9M12 7a5 5 0 1 0 5 5M12 11v2"/>',
  },
  {
    id: "suite",
    label: "策略中心",
    paths: '<path d="M3 20h18M5 16v-5m7 5V6m7 10V3M3 8l5-4 5 2 7-5"/>',
  },
  {
    id: "lab",
    label: "策略中心",
    paths:
      '<path d="M9 3h6"/><path d="M10 3v6l-5.5 9.5A2 2 0 0 0 6.2 21h11.6a2 2 0 0 0 1.7-2.5L14 9V3"/><path d="M7.5 15h9"/>',
  },
  {
    id: "review",
    label: "复盘",
    paths: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  },
  {
    id: "trade",
    label: "策略中心",
    paths:
      '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M3.5 10h17"/><path d="M8 14.5h4"/>',
  },
  {
    id: "risk",
    label: "风控日志",
    paths:
      '<path d="M12 3.5 19 6v5.5c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6z"/><path d="M9.3 12l2 2 3.6-3.8"/>',
  },
  {
    id: "settings",
    label: "设置",
    paths:
      '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
  },
];

const TITLES: Record<ViewId, string> = {
  research: "研究中心",
  suite: "策略中心 · 2.4.0",
  overview: "总览",
  chart: "行情",
  lab: "策略中心",
  review: "复盘",
  trade: "策略中心",
  risk: "风控日志",
  settings: "设置",
};

export function Shell({ children }: { children: ReactNode }) {
  const app = useApp();
  const [focus, setFocus] = useState({ short: 0, long: 0 });
  const [section, setSection] = useState("长期模拟");
  const active =
    app.view === "trade"
      ? "手动账本"
      : app.view === "lab"
        ? "策略筛选"
        : section;
  const clock = bj(app.clock);
  const net = networkInfo();
  const desk = desktop();
  const live = app.source === "live";
  return (
    <div className="app">
      <header className="titlebar">
        <div className="logo">
          <i />
          量化工作台
        </div>
        <div className="deskswitch" role="tablist" aria-label="账本">
          <button
            type="button"
            role="tab"
            aria-selected={app.settings.desk !== "live"}
            className={app.settings.desk !== "live" ? "on paper" : ""}
            onClick={() => setDesk("paper")}
          >
            模拟盘
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={app.settings.desk === "live"}
            className={app.settings.desk === "live" ? "on live" : ""}
            onClick={() => setDesk("live")}
          >
            实盘
          </button>
        </div>
        <div className="crumb">
          / <b>{app.settings.desk === "live" ? "实盘" : TITLES[app.view]}</b>
        </div>
        <div className="spacer" />
        <div className="conn">
          <span className={net.ok ? "dot" : "dot wait"} />
          <span title={net.summary}>
            {net.ok
              ? "盘口推送 · 报价距今 " + net.age + " ms"
              : net.message + (live ? " · 公开接口" : " · 快照")}
          </span>
        </div>
        <div className="mode">
          <span className="dot" />
          {app.settings.desk === "live" ? (
            "实盘未开启"
          ) : (
            <>
              模拟盘{" "}
              <small>
                · 实盘未开启{app.account.example ? " · 示例账本" : ""}
              </small>
            </>
          )}
        </div>
        <div className="clock num">
          {clock.clock}:
          {String(new Date(app.clock).getUTCSeconds()).padStart(2, "0")}
          （北京时间）
        </div>
        <div className="wctl">
          {desk?.lab && (
            <button
              onClick={() => void desk.lab?.({ action: "tray" })}
              title="隐藏到托盘，双击托盘图标恢复"
              aria-label="隐藏到托盘"
            >
              ⇲
            </button>
          )}
          <button onClick={() => desk?.minimize?.()} aria-label="最小化">
            —
          </button>
          <button onClick={() => desk?.maximize?.()} aria-label="最大化">
            □
          </button>
          <button
            className="x"
            onClick={() => desk?.close?.()}
            aria-label="关闭"
          >
            ✕
          </button>
        </div>
      </header>
      <div className="body">
        <nav className="nav">
          {NAV.filter((item) => item.id !== "lab" && item.id !== "trade").map(
            (item) => (
              <button
                key={item.id}
                className={
                  app.settings.desk !== "live" &&
                  (app.view === item.id ||
                    (["lab", "trade"].includes(app.view) &&
                      item.id === "suite"))
                    ? "on"
                    : ""
                }
                onClick={() => {
                  if (app.settings.desk === "live") setDesk("paper");
                  if (item.id === "suite") setSection("长期模拟");
                  setView(item.id);
                }}
              >
                <svg
                  viewBox="0 0 24 24"
                  dangerouslySetInnerHTML={{ __html: item.paths }}
                />
                {item.label}
              </button>
            ),
          )}
          <div className="grow" />
        </nav>
        <main className="main">
          {app.settings.desk === "live" ? (
            <LiveDesk onPaper={() => setDesk("paper")} />
          ) : (
            <>
              {["lab", "suite", "trade"].includes(app.view) ? (
                <>
                  <div className="strategy-switch">
                    {[
                      "长期模拟",
                      "中短线模拟",
                      "滚动验证",
                      "全天候研究",
                      "因子实验室",
                      "策略筛选",
                      "多日研究",
                      "策略归档",
                      "手动账本",
                    ].map((t) => (
                      <button
                        key={t}
                        aria-pressed={active === t}
                        onClick={() => {
                          setSection(t);
                          setView("suite");
                        }}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                  {active === "中短线模拟" ? (
                    <ShortDesk initial={focus.short} />
                  ) : active === "滚动验证" ? (
                    <Study230 />
                  ) : active === "全天候研究" ? (
                    <Sessions />
                  ) : active === "因子实验室" ? (
                    <Discovery />
                  ) : active === "策略筛选" ? (
                    <Evidence />
                  ) : active === "多日研究" ? (
                    <LongResearch />
                  ) : active === "策略归档" ? (
                    <StrategySuite />
                  ) : active === "手动账本" ? (
                    <TradeDesk />
                  ) : (
                    <ForwardDesk initial={focus.long} />
                  )}
                </>
              ) : (
                <OpenAccount.Provider
                  value={(short, index) => {
                    setFocus(
                      short
                        ? { ...focus, short: index }
                        : { ...focus, long: index },
                    );
                    setSection(short ? "中短线模拟" : "长期模拟");
                    setView("suite");
                  }}
                >
                  {children}
                </OpenAccount.Provider>
              )}
            </>
          )}
        </main>
      </div>
      <footer className="status">
        <span className="tag-demo">
          {app.account.example
            ? "示例账本 · 不是本机成交，也不是实盘业绩"
            : "模拟账本 · 不下实盘、不下测试网"}
        </span>
        <span>
          行情：{live ? "币安公开数据" : "本地快照"}
          {app.snapshotAsOf ? (
            <>
              ，快照截至 <b>{bj(app.snapshotAsOf).short}</b>
            </>
          ) : null}
        </span>
        <span>
          模拟范围：<b>长线 BTC / ETH · 中短线高流动性 USDT 永续</b>
        </span>
        <div className="spacer" />
        <span>
          引擎 <b>{app.ready ? "运行中" : "启动中"}</b>
        </span>
        <span>
          风控 <b style={{ color: "var(--acc)" }}>已启用</b>
        </span>
        <span>
          账本 <b>{app.account.example ? "示例" : "模拟"}</b>
        </span>
      </footer>
      {app.toast ? <div className="toast">{app.toast}</div> : null}
    </div>
  );
}
