import { _electron as electron } from 'playwright-core';
import { resolve } from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const profile = mkdtempSync(resolve('release', 'test-suite-'));
writeFileSync(resolve(profile, 'paper-state.json'), JSON.stringify({ v: 1, settings: { pauseNew: true } }));
const app = await electron.launch({
  executablePath: resolve(process.argv[2] || 'release/QuantWorkstationPaper-win32-x64/QuantWorkstationPaper.exe'),
  args: ['--user-data-dir=' + profile, '--disable-gpu'],
});
try {
  const page = await app.firstWindow(),
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  app.on('window', (w) => w.on('pageerror', (e) => errors.push(e.message)));
  await page.locator('body[data-ready="1"]').waitFor();
  await page.evaluate(() => (location.hash = '/suite'));
  await page.locator('[data-start-suite]').click({ timeout: 5000 });
  const cmd = (action, extra = {}) => page.evaluate((x) => window.desktop.lab(x), { action, ...extra });
  await page.locator('.suite .controls').waitFor({ timeout: 10000 });
  const rows = page.locator('.watch .rule');
  await rows.nth(2).click();
  assert.equal(await rows.nth(2).getAttribute('aria-pressed'), 'true');
  assert.equal(await rows.nth(2).evaluate((b) => getComputedStyle(b).borderTopWidth), '0px');
  await rows.first().click();
  await page.screenshot({ path: 'release/strategy-center.png' });
  assert.equal(await page.locator('.suite .controls input').count(),0)
  await page.getByRole('button',{name:'一键重置'}).click()
  await page.getByText('批次 2',{exact:true}).first().waitFor({timeout:5000})
  await page.waitForTimeout(2000);
  const view = await cmd('state');
  console.log('config', view.data.suite.accounts[0].config, errors);
  assert.equal(view.data.suite.accounts[0].config.margin, 500);
  assert.equal(view.data.suite.accounts[0].run, false);
  await page.screenshot({ path: 'release/suite.png' });
  for (let i = 1; i <= 6; i++) {
    await page.locator('[data-suite-tab="' + i + '"]').click({ timeout: 3500 });
    if (i === 6) {
      await page.locator('.suite input').fill('8');
      await page.getByText('应用上限', { exact: true }).click();
    }
  }
  await page.waitForTimeout(30000);
  await page.locator('[data-suite-tab="4"]').click();
  await page.getByText('重放前 10 分钟', { exact: true }).click();
  await page.waitForTimeout(3000);
  const d = (await cmd('state')).data;
  console.log(
    'signals',
    d.suite.tracks.length,
    'books',
    d.suite.grid?.count,
    'results',
    d.suite.grid?.results.length,
    'rows',
    d.rows,
    'errors',
    errors,
  );
  assert.ok(d.suite.grid?.count > 0);
  assert.ok(d.suite.grid.results.length >= 36);
  assert.equal(d.suite.accounts.length, 10);
  assert.equal(d.suite.cap, 8);
  assert.ok(d.suite.accounts.every((a) => !a.run && !a.deals.length));
  assert.ok(d.suite.market.some((x) => x.frames > 20));
  await page.waitForTimeout(2800);
  const logs = await cmd('logs', { after: '' });
  assert.ok(logs.replay.records.some((r) => r.kind === 'experiment' && r.count > 0));
  console.log('Archived experiment retrieved');
  await cmd('stop');
  await cmd('start');
  await page.waitForTimeout(2200);
  const restored = (await cmd('state')).data;
  assert.equal(restored.suite.accounts[0].revision,2);
  assert.equal(restored.suite.accounts[0].config.margin, 500);
  assert.equal(restored.suite.cap, 8);
  assert.ok(restored.suite.tracks.length >= d.suite.tracks.length);
  assert.deepEqual(errors, []);
  await cmd('stop');
  console.log('Suite UI, grid, pause and persistence passed');
} finally {
  await app.close();
}
