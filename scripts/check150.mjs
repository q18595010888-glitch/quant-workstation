import { _electron } from "playwright-core";
import { resolve } from "node:path";
import { mkdtempSync } from "node:fs";
import assert from "node:assert/strict";
const app = await _electron.launch({
  executablePath: resolve(
    process.argv[2] ||
      "release/QuantWorkstationPaper-win32-x64/QuantWorkstationPaper.exe",
  ),
  args: [
    "--disable-gpu",
    "--user-data-dir=" + mkdtempSync(resolve("release", "long-")),
  ],
});
try {
  const p = await app.firstWindow();
  p.setDefaultTimeout(9000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const click = (text) =>
    p.getByRole("button", { name: text, exact: true }).click();
  await click("减少动效");
  await p.locator(".home72.still").waitFor();
  await p.screenshot({ path: "release/home150.png" });
  await click("策略中心");
  await click("策略筛选");
  await p.locator(".matrix").waitFor(); await p.getByText(/指标说明 · 因子/).click(); await p.getByText(/夏普比率 Sharpe/).first().waitFor(); await p.getByText(/指标说明 · 因子/).click();
  assert.equal(await p.locator(".matrix tbody tr").count(), 19);
  await p.getByLabel("对照组合").selectOption("0");
  await click("回撤与月份");
  await p.locator(".corr150").waitFor();
  await p.screenshot({ path: "release/month150.png" });
  await click("策略相关性");
  await p.getByText(/独立模拟账户未纳入/).waitFor();
  await p.screenshot({ path: "release/risk150.png" });
  await click("累计净损益");
  await p.getByLabel("对照组合").selectOption("-1");
  await click("BTC · 持续对冲");
  await p.getByText("不足 50 笔", { exact: true }).waitFor();
  await p.screenshot({ path: "release/evidence150.png" });
  await p.getByLabel("研究范围").selectOption("4");
  await p
    .getByText(/245\.69/)
    .first()
    .waitFor();
  await click("待复核");
  await p.getByText(/研究记录.*待复核/).waitFor();
  await click("多日研究");
  assert.equal(await p.locator(".long72 tbody tr").count(), 10);
  await click("ETH趋势");
  await click("已核对");
  await click("独立模拟");
  await click("多日研究");
  await click("ETH趋势");
  await p
    .getByText(/本机复核.*已核对/)
    .first()
    .waitFor();
  await p.screenshot({ path: "release/long150.png" });
  await click("3 天 · 探索");
  await p.getByText(/探索 · 禁止晋级/).waitFor();
  await click("回测研究");
  await p.getByRole("heading", { name: "策略实验室" }).first().waitFor();
  assert.deepEqual(errors, []);
  console.log("PASS 1.5 UI");
} finally {
  await app.close();
}

