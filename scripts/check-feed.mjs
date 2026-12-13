import { _electron as electron } from 'playwright-core';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const profile = mkdtempSync(resolve('release','feed-'));
writeFileSync(resolve(profile, 'paper-state.json'), JSON.stringify({v:1,settings:{pauseNew:true}}));
const app = await electron.launch({executablePath:resolve(process.argv[2] || 'release/QuantWorkstationPaper-win32-x64/QuantWorkstationPaper.exe'),
  args:['--user-data-dir='+profile,'--disable-gpu']});
try {
  const page = await app.firstWindow();
  page.on('pageerror',e=>console.error(e.message));
  await page.locator('body[data-ready="1"]').waitFor();
  console.log(await app.evaluate(async ({session}) => (await session.defaultSession.resolveProxy('wss://fstream.binance.com/public/stream')).split(' ')[0]));
  await page.evaluate(()=>{location.hash='/trade'});
  for(let i=0;i<Number(process.argv[3] || 6);i++) {
    await page.waitForTimeout(5000);
    console.log(await page.evaluate(()=>[document.querySelector('.conn')?.innerText,
      document.querySelector('[data-network]')?.innerText, ...Array.from(document.querySelectorAll('tr')).filter(r=>/^(BTCUSDT|ETHUSDT|SKHYNIXUSDT|SAMSUNGUSDT)/.test(r.innerText)).slice(0,4).map(r=>r.cells[0].innerText+' '+r.cells[2].innerText)].join(' / ')));
  }
} finally {await app.close()}
