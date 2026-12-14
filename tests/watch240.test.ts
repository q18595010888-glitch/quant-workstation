import { it, vi, expect } from "vitest";
vi.mock("../src/state/store", () => ({
  getState: () => ({ ready: true, settings: { pauseNew: false } }),
}));
vi.mock("../src/engine/market", () => ({
  marketGet: async (path: string) => ({
    data: path.endsWith("time")
      ? { serverTime: Date.now() }
      : path.endsWith("exchangeInfo")
        ? {
            symbols: [
              {
                symbol: "NEWUSDT",
                status: "TRADING",
                contractType: "PERPETUAL",
                marginAsset: "USDT",
                quoteAsset: "USDT",
                filters: [
                  { filterType: "LOT_SIZE", minQty: 0.01, stepSize: 0.01 },
                ],
              },
            ],
          }
        : [{ symbol: "NEWUSDT", quoteVolume: 1e9 }],
  }),
  fetchKlines: async () =>
    Array.from({ length: 112 }, (_, i) => ({
      t: Date.UTC(2026, 11, 12) + (i - 112) * 900000,
      o: 100,
      c: i === 111 ? 99 : 100,
      h: 101,
      l: 98,
      v: 10,
      tb: 5,
    })),
  fetchFunding: async () =>
    [8, 16, 24]
      .map((i) => ({
        t: Date.UTC(2026, 11, 12) - i * 3600000,
        rate: 0.001,
        markPrice: 100,
      }))
      .reverse(),
}));
it("new liquid perp can trigger and settle a full A/B/C comparison", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 11, 12, 0, 0, 57));
  let data = "";
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: (_: string, v: string) => {
      data = v;
    },
  });
  const sockets: Socket[] = [];
  class Socket {
    readyState = 1;
    constructor() {
      sockets.push(this);
    }
    onmessage?: (e: { data: string }) => void;
    close() {}
    sendData(v: object) {
      this.onmessage?.({
        data: JSON.stringify({ data: { s: "NEWUSDT", T: Date.now(), ...v } }),
      });
    }
  }
  vi.stubGlobal("WebSocket", Socket);
  const { watch } = await import("../src/suite/watch240");
  const raw = JSON.parse;
  const book = {
    id: "M03",
    on: true,
    batch: 1,
    last: 0,
    note: "",
    trial: null,
    history: [],
    closing: false,
  };
  const key = "paper.240.short";
  const storage = localStorage;
  vi.resetModules();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) =>
      k === key
        ? JSON.stringify(
            ["M03", "C4", "C8", "K3", "D03", "S04", "C7"].map((id) => ({
              ...book,
              id,
              on: id === "M03",
            })),
          )
        : null,
    setItem: storage.setItem,
  });
  expect(watch).toBeTypeOf("function");
  const stop = (await import("../src/suite/watch240")).watch();
  try {
    await vi.advanceTimersByTimeAsync(4100);
    sockets[0].sendData({ b: [[100, 30]], a: [[100.01, 30]] });
    await vi.advanceTimersByTimeAsync(2100);
    expect(raw(data)[0].trial.symbol).toBe("NEWUSDT");
    sockets[1].sendData({ e: "aggTrade", p: 100.01, q: 50, m: false, a: 1 });
    sockets[0].sendData({ b: [[103, 30]], a: [[103.01, 30]] });
    await vi.advanceTimersByTimeAsync(1250);
    expect(
      raw(data)[0].history[0].rows.map((r: { reason: string }) => r.reason),
    ).toEqual(["止损", "止损", "止损"]);
  } finally {
    stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
