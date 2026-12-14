import { fresh, forwardNames, type Forward } from "./forward200";
export function migrate(
  raw: string,
  current: { accounts: Forward[]; history: Forward[] },
) {
  if (
    current.history.length ||
    current.accounts.some(
      (x) =>
        x.batch !== 1 ||
        x.run ||
        x.pos ||
        x.started ||
        x.trades.length ||
        x.closing,
    )
  )
    throw Error("仅空白长期账本可导入");
  const b = JSON.parse(raw);
  if (
    !["2.0.0", "2.3.0", "2.4.0"].includes(b.version) ||
    !Array.isArray(b.accounts) ||
    b.accounts.length !== 2 ||
    !Array.isArray(b.history)
  )
    throw Error("请选择旧版导出的长期模拟 JSON");
  const fail = () => {
    throw Error("长期账本字段异常，未导入");
  };
  function restore(x: Forward, i: number) {
    if (
      !x ||
      forwardNames[i] !== x.symbol ||
      !Number.isSafeInteger(x.batch) ||
      x.batch < 1 ||
      !Array.isArray(x.trades) ||
      ![x.started, x.day, x.last, x.direction].every(Number.isFinite) ||
      x.closing
    )
      fail();
    const validate = (p: NonNullable<Forward["pos"]>) => {
      if (
        !p ||
        ![p.time, p.signal, p.qty, p.p].every(Number.isFinite) ||
        p.time <= 0 ||
        p.qty <= 0 ||
        p.p <= 0 ||
        Math.abs(p.qty * p.p - 500) > 0.01 ||
        ![-1, 1].includes(p.side)
      )
        fail();
    };
    if (x.pos) validate(x.pos);
    for (const t of x.trades) {
      validate(t);
      if (
        ![t.price, t.end, t.gross, t.fee, t.slip].every(Number.isFinite) ||
        t.end < t.time ||
        typeof t.reason !== "string" ||
        !(
          (t.net === null && t.funding === null) ||
          (Number.isFinite(t.net) && Number.isFinite(t.funding))
        )
      )
        fail();
    }
    return {
      ...fresh(x.symbol, x.batch),
      started: x.started,
      last: x.last,
      direction: x.direction,
      day: x.day,
      pos: x.pos || null,
      trades: x.trades,
      note: "迁移完成 · 请手动启动",
    };
  }
  return {
    accounts: (b.accounts as Forward[]).map(restore),
    history: (b.history as Forward[]).map((x) =>
      restore(x, forwardNames.indexOf(x.symbol)),
    ),
  };
}
