import { _electron } from "playwright-core";
import { resolve } from "node:path";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
const dir = mkdtempSync(resolve("release", "isolated-")),
  old = resolve(dir, "paper-state.json");
writeFileSync(old, "{}");
const app = await _electron.launch({
  executablePath: resolve(
    process.argv[2] ||
      "release/QuantWorkstationPaper-win32-x64/QuantWorkstationPaper.exe",
  ),
  args: ["--disable-gpu", "--paper-offline", "--user-data-dir=" + dir],
});
try {
  const p = await app.firstWindow(),
    errors = [];
  p.setDefaultTimeout(6500);
  p.on("pageerror", (e) => errors.push(e.message));
  const click = (name) => p.getByRole("button", { name, exact: true }).click();
  await p.locator(".home72,.forward200").waitFor();
  assert.equal(
    await app.evaluate(({ app }) => app.getPath("userData")),
    resolve(dir, "versions", "2.4.0"),
  );
  assert.equal(await p.getByRole("button", { name: "交易台" }).count(), 0);
  const cards240 = p.locator(".tiles240 button");
  await cards240.first().waitFor();
  assert.equal(await cards240.count(), 9);
  await p.waitForTimeout(1200); await p.screenshot({ path: "release/home240.png",animations:"disabled",scale:"css" });
  await cards240.nth(7).click();
  await p.locator(".short240 h3").filter({ hasText: "S04" }).waitFor();
  await click("总览");
  await cards240.first().click();
  assert.equal(await p.locator(".study200 input:visible").count(), 0);
  const accounts = ["BTCUSDT", "ETHUSDT"].map((symbol) => ({
    symbol,
    batch: 1,
    run: true,
    closing: false,
    day: 0,
    note: "",
    pos: null,
    trades: [],
    last: 0,
    direction: 0,
    started: 1,
  }));
  await p.locator(".study200 input[type=file]").setInputFiles({
    name: "forward-230.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({ accounts, history: [], version: "2.3.0" }),
    ),
  });
  await p.getByText(/导入成功/).waitFor();
  await p.screenshot({ path: "release/desk240.png" });
  await click("启动模拟");
  await click("暂停模拟");
  await click("一键重置");
  await p.reload();
  await p.locator(".home72,.forward200").waitFor();
  await click("策略中心");
  const cards = await p.locator(".forward200 button").allTextContents();
  assert.match(cards[0], /批次 2/);
  assert.match(cards[1], /批次 1/);
  await click("中短线模拟");
  assert.equal(await p.locator(".short240 .grid200 button").count(), 7);
  await p.screenshot({ path: "release/short240.png" });
  await click("启动模拟");
  await click("暂停新仓");
  await click("一键重置");
  await p.getByText(/第 2 批/).waitFor();
  await click("动态标的池");
  await click("历史检验");
  assert.equal(await p.locator(".short240 tbody tr").count(), 16);
  await p.screenshot({ path: "release/history240.png" });
  await click("滚动验证");
  await p.locator(".stats230").waitFor();
  await p.screenshot({ path: "release/portfolio240.png" });
  await click("36 条规则");
  const count = async (n) =>
    assert.equal(await p.locator(".study200 tbody tr").count(), n);
  await count(30);
  await click("美韩八小时");
  await count(6);
  await click("策略相关性");
  assert.equal(await p.locator(".bar230").count(), 6);
  await click("多因子挖掘");
  await count(12);
  await click("6");
  await p.screenshot({ path: "release/mining240.png" });
  await click("开源规则对照");
  await count(12);
  await click("全天候研究");
  assert.equal(await p.locator(".study200 tbody tr").count(), 48);
  await p.screenshot({ path: "release/all240.png" });
  await click("韩股合约");
  assert.equal(await p.locator(".study200 tbody tr").count(), 16);
  await click("底层正盘对照");
  await click("因子实验室");
  await p.locator(".grid200").waitFor();
  await p.screenshot({ path: "release/factor240.png" });
  for (const t of ["策略筛选", "多日研究", "策略归档", "手动账本", "长期模拟"])
    await click(t);
  assert.deepEqual(errors, []);
  assert.equal(readFileSync(old, "utf8"), "{}");
  console.log("v2.4 desktop checks passed");
} finally {
  await app.close();
}
