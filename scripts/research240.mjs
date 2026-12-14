import { buildSync } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
buildSync({
  entryPoints: ["src/suite/rules240.ts"],
  platform: "node",
  bundle: true,
  format: "esm",
  outfile: "release/rules240.mjs",
});
const { signals, spec } = await import("../release/rules240.mjs");
const data = JSON.parse(readFileSync("release/bars240.json", "utf8")),
  orders = [];
for (let i = 112; i < data.BTC.length; i++) {
  for (const [s, b] of Object.entries(data)) {
    const row = b[i - 1];
    for (const [id, d] of Object.entries(
      signals(b.slice(i - 112, i), row.rate),
    ))
      if (d) orders.push([id, i, spec[id][1], [[s, d]]]);
  }
  const ret = (s) => data[s][i - 1].c / data[s][i - 96].o - 1;
  const diff = ret("SAMSUNG") - ret("SKHYNIX");
  if (Math.abs(diff) > 0.01)
    orders.push([
      "M04",
      i,
      24,
      [
        ["SAMSUNG", Math.sign(diff)],
        ["SKHYNIX", -Math.sign(diff)],
      ],
    ]);
}
writeFileSync("release/orders240.json", JSON.stringify(orders));
