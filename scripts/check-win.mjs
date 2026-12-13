import { _electron as electron } from 'playwright-core';
import { mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const profile = mkdtempSync(resolve('release', 'check-'));
const executablePath = resolve(process.argv[2] || 'release/QuantWorkstationPaper-win32-x64/QuantWorkstationPaper.exe');
const app = await electron.launch({ executablePath, args: [
  '--paper-offline', '--user-data-dir=' + profile, '--disable-gpu'
], timeout: 30000 });
try {
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.locator('body[data-ready="1"]').waitFor();
  const actual = await app.evaluate(({ app }) => app.getPath('userData'));
  assert.equal(resolve(actual).toLowerCase(), profile.toLowerCase());
  assert.equal(await page.evaluate(() => Object.keys(window.desktop).some(k => k.startsWith('secret'))), false);
  for (const view of ['overview', 'chart', 'lab', 'review', 'trade', 'risk', 'settings']) {
    await page.evaluate(v => { location.hash = '/' + v; }, view);
    await page.waitForTimeout(400);
    const content = await page.locator('.screen').first().innerText({ timeout: 5000 });
    assert.ok(content.length > 20);
    if (view === 'trade') {
      assert.ok(content.includes('高频监控') && content.includes('策略对账'));
      for (const id of ['m1_break', 'book_revert']) {
        const toggle = page.locator('[data-mode="' + id + '"]');
        assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
        await toggle.click({ timeout: 5000 });
        assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
        await toggle.click({ timeout: 5000 });
        assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
      }
      assert.ok(await page.locator('[data-mode="s1_flow"]').isDisabled());
      console.log('Both simulation switches passed');
    }
    if (view === 'lab') {
      for (const id of ['m1_break', 'book_revert']) {
        await page.locator('.rowbtn').filter({ hasText: id === 'm1_break' ? '1 分钟高低突破' : '秒级盘口回归' }).first().click({ timeout: 5000 });
        const toggle = page.locator('[data-lab-mode="' + id + '"]');
        await toggle.click({ timeout: 5000 });
        assert.ok((await toggle.innerText()).includes('切换为观察'));
        await toggle.click({ timeout: 5000 });
      }
    }
    console.log(view, content.slice(0, 20));
  }
  // Replay synthetic public quotes only, in the disposable offline profile.
  await page.addInitScript(() => {
    window.WebSocket = class {
      static OPEN = 1;
      readyState = 1;
      constructor(url) {
        if (url.endsWith('/public/stream')) window.testBook = this;
        setTimeout(() => this.onopen?.(), 0);
      }
      send() {}
      close() {}
    };
  });
  await page.evaluate(() => { location.hash = '/trade'; });
  await page.reload();
  await page.locator('body[data-ready="1"]').waitFor();
  for (const id of ['m1_break', 'book_revert']) await page.locator('[data-mode="' + id + '"]').click();
  await page.waitForTimeout(700);
  await page.reload();
  await page.locator('body[data-ready="1"]').waitFor();
  for (const id of ['m1_break', 'book_revert']) {
    assert.equal(await page.locator('[data-mode="' + id + '"]').getAttribute('aria-pressed'), 'true');
  }
  await page.evaluate(async () => {
    const quote = (E, price, B) => window.testBook.onmessage({ data: JSON.stringify({ data: {
      e: 'depthUpdate', s: 'BTCUSDT', b: [[price - 0.1, B]], a: [[price + 0.1, 1]], E,
    } }) });
    for (let i = 0; i < 41; i++) {
      quote(Date.now(), 100000, 1);
      await new Promise(resolve => setTimeout(resolve, 260));
    }
    quote(Date.now(), 99600, 3);
    await new Promise(resolve => setTimeout(resolve, 150));
    quote(Date.now(), 99600, 3);
  });
  await page.waitForTimeout(900);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('qw.v1')));
  assert.ok(saved.account.positions.some(p => p.symbol === 'BTCUSDT' && p.strategyId === 'book_revert'),
    JSON.stringify(saved.logs.slice(0, 4)));
  console.log('Restart and synthetic book execution passed');
  assert.deepEqual(errors, []);
  console.log('Offline desktop smoke test passed');
} finally {
  await app.close();
}
