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
    if (view === 'trade') assert.ok(content.includes('策略对账'));
    console.log(view, content.slice(0, 20));
  }
  assert.deepEqual(errors, []);
  console.log('Offline desktop smoke test passed');
} finally {
  await app.close();
}
