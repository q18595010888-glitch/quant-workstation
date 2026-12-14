import { useSyncExternalStore } from "react";
import { getState } from "../state/store";
import { marketGet, fetchFunding, fetchKlines } from "../engine/market";
import {
  advance,
  start,
  trade,
  result,
  interrupt,
  liquid,
  valid,
  universe,
  type Market,
  type Quote,
  type Trial,
} from "./match240";
import { sealed, DAY } from "./forward200";
import { signals, bar, minute, type Id } from "./rules240";
export const liveIds: Id[] = ["M03", "C4", "C8", "K3", "D03", "S04", "C7"];
type Record240 = { symbol: string; t: number; rows: ReturnType<typeof result> };
function create(id: Id, batch = 1) {
  return {
    id,
    batch,
    on: false,
    closing: false,
    last: 0,
    note: "等待启动",
    trial: null as Trial | null,
    history: [] as Record240[],
  };
}
type Account = ReturnType<typeof create>;
const key = "paper.240.short";
let failure = "",
  msg = "待启动 · 只接收公开数据",
  pool: Market[] = [],
  offset = 0,
  synced = 0,
  ranked = 0;
function read(): Account[] {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const a = JSON.parse(raw) as Account[];
      if (
        a.length !== liveIds.length ||
        !liveIds.every((id, i) => a[i].id === id && Array.isArray(a[i].history))
      )
        throw Error();
      for (const x of a) if (x.trial) interrupt(x.trial, Date.now());
      return a;
    }
  } catch {
    failure = "账本加载失败，已锁定";
  }
  return liveIds.map((id) => create(id));
}
const accounts = read(),
  listeners = new Set<() => void>(),
  quotes = new Map<string, Quote>();
const now = () => Date.now() + offset;
const healthy = () =>
  Date.now() - synced < 90000 && Date.now() >= synced && !sealed(now());
let revision = 0;
function publish(save = true) {
  if (save && !failure)
    try {
      localStorage.setItem(key, JSON.stringify(accounts));
    } catch {
      failure = "存储失败，已停止，请导出";
    }
  revision++;
  listeners.forEach((cb) => cb());
}
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
export function useShort() {
  useSyncExternalStore(subscribe, () => revision);
  return {
    accounts,
    quotes,
    now: now(),
    healthy: healthy(),
    msg: failure || msg,
    failure,
    pool,
    eligible: pool.filter((m) => {
      const q = quotes.get(m.symbol);
      return healthy() && q && liquid(q, now());
    }),
  };
}
export function control(x: Account, cmd: "toggle" | "close" | "reset") {
  if (failure) return;
  if (cmd === "reset") {
    if (x.trial) return;
    try {
      localStorage.setItem(key + "." + x.id + "." + x.batch, JSON.stringify(x));
    } catch {
      failure = "无法归档";
      publish(false);
      return;
    }
    Object.assign(x, create(x.id, x.batch + 1));
  } else if (cmd === "close") {
    if (!x.trial) return;
    x.on = false;
    x.closing = true;
    interrupt(x.trial, now());
    x.note = "等待盘口平仓";
  } else {
    x.on = !x.on;
    if (!x.on && x.trial) interrupt(x.trial, now());
    x.note = x.on ? "已启动 · 等待收盘确认" : "停止新仓，继续管理已有持仓";
  }
  publish();
}
export function download() {
  const archive = Object.keys(localStorage)
    .filter((k) => k.startsWith(key + "."))
    .map((k) => JSON.parse(localStorage.getItem(k)!));
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify({ version: "2.4.0", accounts, archive })], {
      type: "application/json",
    }),
  );
  link.download = "short-240-" + Date.now() + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
const settling = new Set<Account>();
async function settle(x: Account, a: Trial) {
  if (settling.has(x)) return;
  settling.add(x);
  try {
    const end = Math.max(
      a.begin,
      ...a.lanes.flatMap((l) => l.fills.map((p) => p.t)),
    );
    const history = await fetchFunding(a.symbol, a.begin - DAY, end).catch(
      () => null,
    );
    const prior = history?.filter((f) => f.t <= a.begin);
    const fees = history?.filter((f) => f.t > a.begin);
    const step =
      prior && prior.length >= 2
        ? Math.round((prior.at(-1)!.t - prior.at(-2)!.t) / 3600000) * 3600000
        : 0;
    const next = prior?.length ? prior.at(-1)!.t + step : 0;
    if (x.trial !== a || failure) return;
    const crosses = !step || end >= next - 60000;
    const rows = result(
      a,
      !fees ||
        (crosses &&
          (!step ||
            !fees.length ||
            Math.abs(fees[0].t - next) > 60000 ||
            fees.some(
              (f, i) => i && Math.abs(f.t - fees[i - 1].t - step) > 60000,
            ) ||
            end >= fees.at(-1)!.t + step - 60000))
        ? null
        : fees,
    );
    x.history.push({ symbol: a.symbol, t: a.signal, rows });
    x.note = rows.some((p) => p.net === null) ? "资金费待核" : "本轮已结算";
    x.trial = null;
    x.closing = false;
    publish();
  } finally {
    settling.delete(x);
  }
}
export function watch() {
  let stopped = false,
    busy = false,
    depth: WebSocket | undefined,
    tape: WebSocket | undefined,
    route = "",
    retry = 0;
  const cancel = () => {
    quotes.clear();
    for (const x of accounts) if (x.trial) interrupt(x.trial, now());
    publish();
  };
  function disconnect() {
    route = "";
    depth?.close();
    tape?.close();
    depth = tape = undefined;
    cancel();
  }
  function connect() {
    const symbols = [
      ...new Set([
        ...pool.map((m) => m.symbol),
        ...accounts.flatMap((x) => (x.trial ? [x.trial.symbol] : [])),
      ]),
    ].sort();
    const next = symbols.join("/");
    if (!next || next === route || Date.now() < retry) return;
    if (route) disconnect();
    route = next;
    const socket = (type: string, stream: string) => {
      const ws = new WebSocket(
        "wss://fstream.binance.com/" +
          type +
          "/stream?streams=" +
          symbols.map((s) => s.toLowerCase() + "@" + stream).join("/"),
      );
      ws.onclose = () => {
        if (!stopped && (ws === depth || ws === tape)) {
          retry = Date.now() + 5000;
          disconnect();
          msg = "行情断开，等待重连";
        }
      };
      ws.onmessage = (e) => {
        if (stopped || failure || !healthy() || (ws !== depth && ws !== tape))
          return;
        try {
          const d = JSON.parse(e.data).data,
            t = now(),
            s = d.s;
          if (type === "public") {
            const q = {
              t: +d.T,
              b: +d.b[0][0],
              bq: +d.b[0][1],
              a: +d.a[0][0],
              aq: +d.a[0][1],
            };
            if (valid(q, t) && q.t > (quotes.get(s)?.t || 0)) quotes.set(s, q);
          } else if (
            d.e === "aggTrade" &&
            t >= d.T &&
            t - d.T < 3000 &&
            typeof d.m === "boolean"
          ) {
            for (const x of accounts)
              if (
                x.trial &&
                x.trial.symbol === s &&
                x.trial.lanes.some((l) => l.order)
              ) {
                const a = x.trial;
                const q = quotes.get(s);
                if (!q || !valid(q, t)) {
                  interrupt(a, t);
                  publish();
                  continue;
                }
                if (
                  getState().settings.pauseNew &&
                  a.lanes.some((l) => l.order && !l.exit)
                )
                  interrupt(a, t);
                const before = a.lanes.reduce((n, l) => n + l.fills.length, 0);
                trade(a, {
                  id: +d.a,
                  t: +d.T,
                  qty: +d.q,
                  price: +d.p,
                  sell: d.m,
                });
                if (before !== a.lanes.reduce((n, l) => n + l.fills.length, 0))
                  publish();
              }
          }
        } catch {
          /* ignore malformed public messages */
        }
      };
      return ws;
    };
    depth = socket("public", "depth5");
    tape = socket("market", "aggTrade");
  }
  let scanned = 0;
  async function scan() {
    if (busy || failure || stopped) return;
    if (!accounts.some((x) => x.on || x.trial)) {
      if (route) disconnect();
      msg = "未运行";
      publish(false);
      return;
    }
    busy = true;
    try {
      if (Date.now() - synced > 45000 || !healthy()) {
        const t = Date.now(),
          server = Number(
            ((await marketGet("/fapi/v1/time")).data as { serverTime: number })
              .serverTime,
          );
        if (stopped) return;
        if (
          !Number.isSafeInteger(server) ||
          Date.now() - t > 2500 ||
          Math.abs(server - t) > 60000
        )
          throw Error("校时失败");
        offset = server - (Date.now() + t) / 2;
        synced = Date.now();
      }
      if (!healthy() || sealed(now() - 112 * bar)) {
        msg = "封存期暂停";
        return;
      }
      if (accounts.some((x) => x.trial) && !route) connect();
      if (
        Date.now() - ranked > 300000 &&
        !accounts.some((x) => x.trial?.lanes.some((l) => l.order))
      ) {
        const [info, tick] = await Promise.all([
          marketGet("/fapi/v1/exchangeInfo"),
          marketGet("/fapi/v1/ticker/24hr"),
        ]);
        if (stopped) return;
        pool = universe((info.data as any).symbols, tick.data as any[]);
        ranked = Date.now();
      }
      connect();
      const t = now(),
        boundary = Math.floor(t / bar) * bar,
        signal = boundary + minute;
      if (
        !healthy() ||
        sealed(boundary - 112 * bar) ||
        t < signal ||
        t >= signal + 90000 ||
        scanned >= signal ||
        getState().settings.pauseNew ||
        depth?.readyState !== 1 ||
        tape?.readyState !== 1 ||
        Date.now() - ranked > 360000
      )
        return;
      const targets = pool.filter((m) => {
        const q = quotes.get(m.symbol);
        return q && liquid(q, t);
      });
      if (!targets.length) return;
      scanned = signal;
      const pending = accounts.filter(
        (x) => x.on && !x.trial && x.last < signal,
      );
      if (!pending.length) return;
      const revs = pending.map((x) => x.batch);
      const results = await Promise.allSettled(
        targets.map(async (m, i) => {
          await new Promise((resolve) => setTimeout(resolve, i * 250));
          if (stopped || failure) throw Error();
          const candles = await fetchKlines(m.symbol, "15m", 114);
          const b = candles.filter((c) => c.t < boundary).slice(-112);
          if (b.length !== 112 || b.at(-1)!.t !== boundary - bar)
            throw Error("数据缺口");
          let rate: number | undefined;
          if (pending.some((x) => x.id === "M03" || x.id === "C8")) {
            const f = await fetchFunding(
              m.symbol,
              boundary - DAY,
              boundary - 1,
            ).catch(() => []);
            if (
              f.length >= 3 &&
              f[0].t - boundary + DAY <= 9 * 3600000 &&
              f.every((v, i) => !i || v.t - f[i - 1].t <= 9 * 3600000) &&
              boundary - f.at(-1)!.t <= 9 * 3600000
            )
              rate = f.reduce((n, x) => n + x.rate, 0);
          }
          return { m, r: signals(b, rate) };
        }),
      );
      if (
        stopped ||
        failure ||
        !healthy() ||
        now() >= signal + 90000 ||
        getState().settings.pauseNew ||
        tape?.readyState !== 1 ||
        depth?.readyState !== 1
      )
        return;
      for (const [i, x] of pending.entries()) {
        if (!x.on || x.trial || x.batch !== revs[i]) continue;
        x.last = signal;
        x.note =
          "未触发 · 有效数据 " +
          results.filter((r) => r.status === "fulfilled").length +
          "/" +
          targets.length;
        for (const v of results) {
          if (v.status !== "fulfilled") continue;
          const { m, r } = v.value,
            q = quotes.get(m.symbol),
            d = r[x.id];
          if (!q || !d || !liquid(q, now())) continue;
          try {
            x.trial = start(x.id, m, q, Math.floor(now()), d, signal);
            x.note = "模拟对照中";
            break;
          } catch {
            continue;
          }
        }
      }
      publish();
    } catch (e) {
      msg = "等待重试 · " + String(e).slice(0, 80);
    } finally {
      busy = false;
    }
  }
  function pulse() {
    if (failure || stopped) return;
    if (!healthy() || sealed(now() - 112 * bar)) {
      if (route) disconnect();
      return;
    }
    const t = Math.floor(now());
    for (const x of accounts) {
      const a = x.trial;
      if (!a) continue;
      if (a.lanes.every((l) => l.done)) {
        void settle(x, a);
        continue;
      }
      const q = quotes.get(a.symbol);
      if (!q || !valid(q, t)) {
        if (a.lanes.some((l) => l.order)) {
          interrupt(a, t);
          publish();
        }
        x.note = "盘口过期，等待新报价";
        continue;
      }
      const old = JSON.stringify(a);
      if (
        getState().settings.pauseNew &&
        a.lanes.some((l) => l.order && !l.exit)
      )
        interrupt(a, t);
      advance(a, q, t, x.closing);
      x.note = "模拟对照中";
      if (JSON.stringify(a) !== old) publish();
    }
  }
  const id = setInterval(() => {
    if (!getState().ready) return;
    if (
      route &&
      depth?.readyState === 1 &&
      tape?.readyState === 1 &&
      healthy() &&
      Date.now() - ranked < 360000
    )
      msg = "公开行情监测中 · 每15分钟检查";
    void scan();
    publish(false);
  }, 3000);
  const beat = setInterval(pulse, 500);
  return () => {
    stopped = true;
    clearInterval(id);
    clearInterval(beat);
    if (route) disconnect();
  };
}
