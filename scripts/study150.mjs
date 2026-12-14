import { buildSync } from "esbuild";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
buildSync({
  entryPoints: ["src/suite/lab150.ts"],
  platform: "node",
  bundle: true,
  outfile: "release/study150.cjs",
});
const { jobs, replay, days, assess, label, stress, familyTest } = createRequire(
  import.meta.url,
)("../release/study150.cjs");
const root = process.argv[2] || "release/study04";
mkdirSync(root, { recursive: true });
const table = [],
  records = [],
  rolling = [];
const save = (name, rows) =>
  writeFileSync(
    root + "/" + name + ".csv",
    "\ufeff" +
      [
        Object.keys(rows[0]).join(","),
        ...rows.map((r) => Object.values(r).join(",")),
      ].join("\n"),
  );
const adjustments = new Map(); for (const j of jobs) {
  const name = label(j);
  for (const [period, start, end] of [
    ["开发", days.indexOf("2026-07-01"), days.length - 1],
    ["全期", 0, days.length - 1],
    ["早期", 0, days.indexOf("2025-01-01") - 1],
    ["中期", days.indexOf("2025-01-01"), days.indexOf("2026-01-01") - 1],
    ["近期", days.indexOf("2026-01-01"), days.length - 1],
  ]) {
    const r = replay(j, start, end),
      a = assess(r),
      s = stress(r);
    if(!adjustments.has(period)) adjustments.set(period,familyTest(jobs.map(x=>replay(x,start,end)))); table.push({ adjustedP: a.n ? adjustments.get(period)[jobs.indexOf(j)] : null,
      name,
      period,
      ...a,
      low: s?.low,
      high: s?.high,
      dd95: s?.dd95,
    });
    for (const t of r.trades) records.push({ name, period, ...t });
    if (period === "开发" || period === "全期")
      console.log(
        name,
        period,
        a.n,
        a.net?.toFixed(2),
        a.stress?.toFixed(2),
        s?.low.toFixed(2),
      );
  }
  for (let i = 0; i + 269 < days.length; i += 90) {
    const train = assess(replay(j, i, i + 179)),
      test = assess(replay(j, i + 180, i + 269));
    rolling.push({
      name,
      start: days[i],
      forward: days[i + 180],
      end: days[i + 269],
      train: train.net,
      test: test.net,
      n: test.n,
    });
  }
}
save("分组", table);
save("逐笔", records);
save("滚动", rolling);

