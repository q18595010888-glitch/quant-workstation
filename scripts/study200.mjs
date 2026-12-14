import {buildSync} from 'esbuild'
import {createRequire} from 'node:module'
import {mkdirSync,writeFileSync} from 'node:fs'
mkdirSync('release',{recursive:true})
buildSync({entryPoints:['src/suite/factor200.ts'],platform:'node',bundle:true,outfile:'release/factor200.cjs'})
const {experiment,calendar,names}=createRequire(import.meta.url)('../release/factor200.cjs')
const root=process.argv[2]||'release/study06'
mkdirSync(root,{recursive:true})
const records=[],table=[]
for(const year of ['全部','2024','2025','2026']){
 const dates=calendar.filter(d=>year==='全部'||d.startsWith(year))
 for(let k=0;k<names.length;k++){
 const {windows,path,ic,...out}=experiment(k,calendar.indexOf(dates[0]),calendar.indexOf(dates.at(-1)))
 table.push({year,...out,ic1:ic[0],ic3:ic[1],ic7:ic[2]})
 for(const w of windows)for(const leg of w.legs) records.push({year,name:out.name,signal:w.date+' 00:00',entry:w.date+' 01:00',exit:w.exit+' 01:00',reason:'7d',weight:1/w.legs.length,...leg,portfolioNet:w.net})
 console.log(year,out.name,out.n,out.net.toFixed(2),out.stress.toFixed(2),out.low?.toFixed(2))
 }}
for(const [file,items] of [['组合',table],['逐腿',records],['对冲压力',createRequire(import.meta.url)('../src/suite/margin200.json')]]){
writeFileSync(root+'/'+file+'.csv','\ufeff'+[Object.keys(items[0]).join(','),...items.map(x=>Object.values(x).join(','))].join('\n'))}
