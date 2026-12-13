import { _electron as electron } from 'playwright-core';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const profile = mkdtempSync(resolve('release', 'verify-lab-'));
writeFileSync(resolve(profile, 'paper-state.json'), JSON.stringify({ v: 1, settings: { pauseNew: true } }));
const exe = resolve(process.argv[2] || 'release/QuantWorkstationPaper-win32-x64/QuantWorkstationPaper.exe');
const app = await electron.launch({ executablePath: exe, args: ['--user-data-dir=' + profile, '--disable-gpu'] });
try {
  const page = await app.firstWindow();
  const errors = [];
  app.on('window', (p) => p.on('pageerror', (e) => errors.push(e.message)));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.locator('body[data-ready="1"]').waitFor();
  await page.evaluate(() => (location.hash = '/research'));
  const cmd = (action, args = {}) => page.evaluate((data) => window.desktop.lab(data), { action, ...args });
  const restricted = process.argv.includes('--restricted');
  if (restricted)
    await app.evaluate(({ ipcMain, app }) => {
      app.on('browser-window-created', (_, window) => {
        window.webContents.session.webRequest.onBeforeRequest({ urls: ['wss://stream.binance.com/*'] }, (_d, cb) =>
          cb({ cancel: true }),
        );
      });
      ipcMain.removeHandler('net:fetch');
      ipcMain.handle('net:fetch', (_e, url) => {
        const domain = new URL(url).hostname;
        if (domain === 'www.okx.com')
          return { ok: true, body: JSON.stringify({ code: '0', data: [{ ts: String(Date.now()) }] }) };
        if (domain === 'api.exchange.coinbase.com')
          return { ok: true, body: JSON.stringify({ epoch: Date.now() / 1000 }) };
        return { ok: false, status: domain === 'api.bybit.com' ? 403 : 451, body: '' };
      });
    });
  await page.locator('[data-collector]').click();
  let d;
  const n = Number(process.argv[3] || 6);
  for (let i = 0; i < n; i++) {
    await page.waitForTimeout(5000);
    const info = await cmd('state');
    d = info.data;
    console.log(
      JSON.stringify({
        error: info.problem || d?.fault,
        active: info.active,
        ready: info.ready,
        rows: d?.rows,
        MB: d?.bytes / 1048576,
        raw: d?.raw / 1048576,
        status: d?.status,
        us: d?.universe.length,
        quotes: d?.quotes.filter((q) => q.symbol === 'BTCUSDT').map((q) => q.venue),
        prints: d?.flow[0]?.count,
        seconds: (Date.now() - d?.started) / 1000,
        errors,
      }),
    );
    if (!d) break;
    assert.ok(d.paused);
  }
  assert.ok(d?.rows > 0);
  console.log(
    'Source status',
    d.health.reference,
    d.health.catalog,
    d.health.probes.map((x) => x.state),
    d.analysis.board?.workers,
  );
  if (restricted) {
    assert.ok(d.health.reference.includes('OKX') && d.health.reference.includes('Coinbase'));
    assert.ok(d.health.catalog.includes('451'));
    assert.ok(d.health.probes[3].state.includes('403'));
    assert.ok(!d.ranked);
    assert.ok(d.status['币安现货'] !== '在线');
    assert.ok(d.health.links.find((x) => x.id === '币安现货').retry > 0);
    assert.ok(d.health.links.find((x) => x.id === '永续').count > 0);
    await page.evaluate(() =>
      window.desktop.labSettings({
        pauseNew: false,
        takerFeeBps: 5,
        slippageBps: 2,
        maxMargin: 0,
        leverageMin: 1,
        leverageMax: 1,
      }),
    );
    await page.waitForTimeout(200);
    const checked = (await cmd('state')).data;
    assert.ok(!checked.paused && checked.health.gate.includes('仅观察'));
    await cmd('trial', { index: 0, on: true });
    await page.waitForTimeout(1100);
    assert.ok(!(await cmd('state')).data.trials[0].run);
  }
  assert.ok(d.analysis.board?.workers > 0);
  assert.ok(d.analysis.board?.rows > 0);
  if (n >= 15) assert.ok(d.analysis.board.end - d.started > 60000);
  console.log('Auto replay elapsed ms', d.analysis.board.end - d.started);
  assert.deepEqual(errors, []);
  for (const name of ['连接诊断', '订单流', '策略对照', '存储与回放', '延迟与领先', '五档深度', '研究排行榜'])
    await page.locator('.research .tabs button').filter({ hasText: name }).click({ timeout: 5000 });
  assert.ok(d.analysis.latency.some((x) => x.n > 0));
  assert.ok(d.quotes.some((q) => q.levels?.length === 5));
  await page.locator('[data-recompute]').click({ timeout: 5000 });
  await page.waitForTimeout(1500);
  const analysis = (await cmd('state')).data.analysis;
  assert.ok(analysis.board?.results.length > 0, analysis.error);
  assert.ok((await page.locator('[data-ranking] tbody tr').count()) > 0);
  console.log('Analysis passed', analysis.latency.length, analysis.board.rows, analysis.board.results.length);
  const result = await cmd('replay', { start: Date.now() - 60000, symbol: 'BTCUSDT' });
  console.log('Replay', result.replay?.length);
  assert.ok(result.replay.length > 0);
  await cmd('stop');
  await cmd('start');
  await page.waitForTimeout(2200);
  const restored = await cmd('state');
  assert.ok(restored.data.rows >= d.rows);
  assert.ok(restored.data.trials.every((t) => !t.run));
  assert.deepEqual(errors, []);
  await cmd('stop');
  console.log('Archive reopened; pass');
} finally {
  await app.close();
}
