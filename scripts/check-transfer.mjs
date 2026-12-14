import { _electron as electron } from 'playwright-core';
import { resolve } from 'node:path';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const profile = mkdtempSync(resolve('release', 'verify-transfer-'));
writeFileSync(resolve(profile, 'paper-state.json'), JSON.stringify({ v: 1, settings: { pauseNew: true } }));
const app = await electron.launch({
  executablePath: resolve(process.argv[2] || 'release/QuantWorkstationPaper-win32-x64/QuantWorkstationPaper.exe'),
  args: ['--user-data-dir=' + profile, '--disable-gpu'],
});
try {
  const page = await app.firstWindow(),
    errs = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.locator('body[data-ready="1"]').waitFor();
  await page.evaluate(() => (location.hash = '/suite'));
  const cmd = (action, more = {}) => page.evaluate((c) => window.desktop.lab(c), { action, ...more });
  const select = (file) =>
    app.evaluate(({ dialog }, f) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] });
    }, file);
  await select(profile);
  assert.equal((await cmd('pack:dir')).dir, profile);
  await page.locator('[data-start-suite]').click();
  await page.getByText('研究数据包', { exact: true }).click();
  async function poll(fn) {
    for (let i = 0; i < 160; i++) {
      const s = await cmd('state');
      if (fn(s)) return;
      await page.waitForTimeout(300);
    }
    throw Error('poll timed out');
  }
  await poll((s) => s.data?.rows > 30);
  async function wait() {
    await poll((s) => !s.transfer.busy);
    const t = (await cmd('state')).transfer;
    console.log(t.notice);
    assert.ok(t.last && existsSync(t.last) && t.notice.includes('导出成功'));
    return t;
  }
  await page.getByText('一键导出 ZIP', { exact: true }).click();
  await page.waitForTimeout(500);
  const t = await wait();
  assert.equal(t.cursor, 0);
  await cmd('pack:export', { mode: 'increment' });
  const a = await wait();
  assert.ok(a.cursor > 0);
  await page.waitForTimeout(4500);
  await cmd('pack:export', { mode: 'increment' });
  const b = await wait();
  assert.ok(b.cursor > a.cursor);
  await select(b.last);
  const p = await cmd('pack:import');
  assert.equal(p.start, a.cursor);
  console.log('increment', p.rows);
  await cmd('stop');
  await select(t.last);
  await page.waitForTimeout(2000);

  await page.getByText('选择 ZIP 并校验', { exact: true }).click();
  await page.getByText(/SHA-256 通过/).waitFor({ timeout: 10000 });
  await page.getByText('离线重放', { exact: true }).click();
  await page.getByText(/已处理 .*五档快照/).waitFor({ timeout: 15000 });
  console.log(await page.getByText(/已处理 .*五档快照/).textContent());
  assert.equal((await cmd('state')).active, false);
  assert.deepEqual(errs, []);
  console.log('Temporary profile, full ZIP, incremental cursor, import and isolated playback passed');
} finally {
  await app.close();
}
