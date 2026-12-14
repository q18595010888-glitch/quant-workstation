import { _electron as electron } from 'playwright-core';
import { resolve } from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const profile = mkdtempSync(resolve('release', 'verify-overview-'));
const dir = resolve(profile, 'ResearchData');
mkdirSync(dir);
const p = {
  qty: 1,
  symbol: 'BTCUSDT',
  entry: 100,
  side: 'short',
  s: 1,
  leverage: 1,
  lev: 1,
  openedAt: Date.now(),
  opened: Date.now(),
  margin: 100,
  stop: 101,
  target: 98,
  fund: 0,
  funding: 0,
  scale: 1,
};
writeFileSync(
  resolve(dir, 'paper-open-positions-v1.json'),
  JSON.stringify({ now: Date.now(), trials: [[p], []], accounts: [{ revision: 2, positions: [p] }] }),
);
const app = await electron.launch({
  executablePath: resolve(process.argv[2] || 'release/QuantWorkstationPaper-win32-x64/QuantWorkstationPaper.exe'),
  args: ['--user-data-dir=' + profile, '--disable-gpu'],
});
try {
  const page = await app.firstWindow(),
    errs = [];
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.locator('body[data-ready="1"]').waitFor();
  await page.evaluate(() => (location.hash = '/overview'));
  await page.getByText('S01 #2', { exact: true }).waitFor();
  await page.getByText('研究 A', { exact: true }).waitFor();
  assert.ok((await page.getByText('S01 #2', { exact: true }).locator('..').innerText()).includes('—'));
  console.log('Two accounts on overview, stale valuation suppressed');
  await page.evaluate(() => (location.hash = '/suite'));
  await page.locator('[data-start-suite]').click();
  await page.locator('.suite .controls').waitFor();
  assert.equal(await page.locator('.suite .controls input').nth(1).inputValue(), '500');
  const cmd = (action) => page.evaluate((action) => window.desktop.lab({ action }), action);
  await page.getByText('启动模拟', { exact: true }).click({ timeout: 35000 });
  await page.getByText('暂停新仓', { exact: true }).first().waitFor();
  const s = (await cmd('state')).data.suite;
  assert.equal(s.accounts.filter((x) => x.run).length, 1);
  assert.equal(s.accounts[0].run, true);
  await page.locator('.suite .editor').getByText('暂停新仓', { exact: true }).click();
  await cmd('stop');
  assert.deepEqual(errs, []);
  console.log('Default one-click simulation, only selected account passed');
} finally {
  await app.close();
}
