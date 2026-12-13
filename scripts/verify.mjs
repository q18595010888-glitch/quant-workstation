import { chromium } from 'playwright-core';
import fs from 'node:fs';

const out = '/tmp/qw-shots';
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (err) => errors.push(String(err)));
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text());
});

await page.goto('http://127.0.0.1:5173/#/overview', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('body[data-ready="1"]', { timeout: 20000 });
await page.waitForFunction(() => document.body.innerText.includes('行情已连接'), { timeout: 20000 }).catch(() => {});
await page.waitForTimeout(600);

const boot = await page.evaluate(() => ({
  ready: document.body.dataset.ready,
  text: document.body.innerText.slice(0, 400),
  source: document.querySelector('.conn')?.textContent,
}));
console.log('BOOT', JSON.stringify(boot));

async function shot(name) {
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${out}/${name}.png` });
}

await page.getByRole('button', { name: '行情' }).click();
await page.waitForTimeout(2200);
const chartText = await page.locator('main').innerText();
console.log('CHART has NVDA', chartText.includes('NVDA'), 'has book or empty', chartText.includes('盘口'));
await shot('chart');
const canvas = page.locator('canvas').first();
const box = await canvas.boundingBox();
if (box) {
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -180);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await page.mouse.up();
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
}
await page.getByRole('button', { name: '市价' }).click();
await page.getByRole('button', { name: /确认开多/ }).click();
await page.waitForTimeout(500);
const afterBuy = await page.locator('main').innerText();
console.log('ORDER ok text', /已成交|持仓 1|10x/.test(afterBuy));

await page.getByRole('button', { name: /确认开多|记录这次拦截/ }).click();
await page.waitForTimeout(300);
const rejected = await page.locator('main').innerText();
console.log('REJECT same symbol', rejected.includes('一个仓位') || rejected.includes('拦截') || rejected.includes('已有仓位'));
await page.waitForTimeout(2800);

await page.getByRole('button', { name: '策略实验室' }).click();
await page.waitForTimeout(600);
const lab = await page.locator('main').innerText();
console.log('LAB has trades header', lab.includes('逐笔交易'), 'net', lab.match(/扣费净收益[\s\S]{0,40}/)?.[0]?.replace(/\s+/g, ' '));
await shot('lab');
const tradeRow = page.locator('table tbody tr').filter({ hasText: 'USDT' }).first();
if (await tradeRow.count()) {
  await tradeRow.click();
  await page.waitForTimeout(500);
}
console.log('REVIEW url', page.url());
await shot('review');

await page.getByRole('button', { name: '交易台' }).click();
await page.waitForTimeout(300);
await shot('trade');
await page.getByRole('button', { name: '实盘 · 未开启' }).click();
const liveText = await page.locator('main').innerText();
console.log('LIVE disabled', liveText.includes('没有下单'));
await page.getByRole('button', { name: '模拟盘', exact: true }).click();

await page.getByRole('button', { name: '风控日志' }).click();
await page.waitForTimeout(400);
await shot('risk');

await page.getByRole('button', { name: '设置' }).click();
await page.waitForTimeout(300);
await shot('settings');
await page.getByRole('button', { name: '浅色' }).click();
await page.waitForTimeout(200);
const theme = await page.evaluate(() => document.documentElement.dataset.theme);
console.log('LIGHT theme', theme);
await page.getByRole('button', { name: '深色' }).click();
await page.getByRole('button', { name: '允许实盘交易' }).click({ force: true }).catch(() => {});
const pressed = await page.locator('.switch').getAttribute('aria-pressed');
console.log('LIVE switch', pressed);

await page.getByRole('button', { name: '总览' }).click();
await page.waitForTimeout(400);
await shot('overview');

console.log('ERRORS', errors.slice(0, 12));
await browser.close();
