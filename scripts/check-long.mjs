import {_electron} from 'playwright-core'
import {resolve} from 'node:path'
import {mkdtempSync} from 'node:fs'
import assert from 'node:assert/strict'
const app=await _electron.launch({executablePath:resolve(process.argv[2]||'release/QuantWorkstationPaper-win32-x64/QuantWorkstationPaper.exe'),args:['--disable-gpu','--user-data-dir='+mkdtempSync(resolve('release','long-'))]})
try{
const p=await app.firstWindow()
p.setDefaultTimeout(9000)
const errors=[]
p.on('pageerror',e=>errors.push(e.message))
const click=text=>p.getByRole('button',{name:text,exact:true}).click()
await click('减少动效')
await p.locator('.home72.still').waitFor()
await p.screenshot({path:'release/home110.png'})
await click('策略中心')
await click('多日研究')
assert.equal(await p.locator('.long72 tbody tr').count(),10)
await click('ETH趋势')
await click('已核对')
await click('独立模拟')
await click('多日研究')
await click('ETH趋势')
await p.getByText(/本机复核.*已核对/).first().waitFor()
await p.screenshot({path:'release/long110.png'})
await click('3 天 · 探索')
await p.getByText(/探索 · 禁止晋级/).waitFor()
await click('回测研究')
await p.getByRole('heading',{name:'策略实验室'}).first().waitFor()
assert.deepEqual(errors,[])
console.log('PASS 1.1 UI')
}finally{await app.close()}
