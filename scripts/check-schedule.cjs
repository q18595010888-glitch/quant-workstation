const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const transfer=require('../electron/transfer.cjs')
const folder=fs.mkdtempSync(path.resolve('release','schedule-'))
async function main(){
 let tick,send,handler
 const old=global.setInterval
 global.setInterval=fn=>{tick=fn;return {unref(){}}}
 const api=transfer({app:{getPath:()=>folder},ipcMain:{handle:(name,h)=>handler=h},source:()=>folder,active:()=>1,send:x=>send=x})
 global.setInterval=old
 tick();assert.equal(send,undefined)
 await api.command({action:'pack:auto',hour:1,on:true})
 tick()
 for(let i=0;!send&&i<100;i++)await new Promise(r=>setTimeout(r,50))
 assert.ok(send.inc&&send.raw)
 await api.cancel()
 assert.equal(api.status().cursor,0)
 await api.command({action:'pack:export',mode:'increment'})
 const put=d=>handler({sender:1},{...d,id:send.id})
 await put({entries:Object.fromEntries(Array.from({length:10},(_,i)=>[i,i?'col\n':'[]']))})
 const end=Date.now()
 await put({meta:{rows:0,start:0,end,first:0,last:0,samples:0,omitted:0,counts:Array(9).fill(0)}})
 assert.equal(api.status().cursor,end)
 const {openPack}=require('../electron/pack.cjs')
 const p=await openPack(api.status().last);p.close()
 const file=fs.readFileSync(api.status().last),broken=path.join(folder,'truncated.zip')
 fs.writeFileSync(broken,file.subarray(0,file.length-30))
 await assert.rejects(openPack(broken))
 console.log('Daily catch-up, cancellation, successful cursor, empty market, corrupt archive rejection passed')
}
main().catch(e=>{console.error(e);process.exitCode=1})
