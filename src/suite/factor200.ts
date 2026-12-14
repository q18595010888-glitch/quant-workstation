import panel from './panel200.json'
export const assets=Object.keys(panel) as (keyof typeof panel)[]
export const names=['七日动量','低波动','低资金费','成交额增长','等权多头']
export const calendar=panel.BTC.map(b=>b.date)
type Bars=typeof panel.BTC
const sum=(v:number[])=>v.reduce((a,b)=>a+b,0)
export const avg=(v:number[])=>v.length?sum(v)/v.length:null
function rank(x:number[]){return x.map(a=>x.reduce((n,b)=>n+(b<a?1:b===a?.5:0),0))}
export function corr(x:number[],y:number[]){
 if(!x.length||x.length!==y.length)return null
 const u=avg(x)!,v=avg(y)!
 const den=Math.sqrt(sum(x.map(a=>(a-u)**2))*sum(y.map(a=>(a-v)**2)))
 return den?sum(x.map((a,i)=>(a-u)*(y[i]-v)))/den:null
}
export function score(x:Bars,i:number,k:number){
 const w=x.slice(i-7,i)
 const r=w.map(z=>z.c/z.o-1),m=avg(r)!
 if(k===0)return w[6].c/w[0].o-1
 if(k===1)return -Math.sqrt(sum(r.map(v=>(v-m)**2))/7)
 if(k===2)return -sum(w.map(v=>v.rate))
 if(k===3)return sum(w.map(v=>v.volume))/sum(x.slice(i-14,i-7).map(v=>v.volume))-1
 return 0
}
export function experiment(k:number,start:number,end:number,data=panel){
 if(start<0||end>=calendar.length||end-start<21||start>end)throw Error('至少需要22个自然日')
 const windows=[]
 for(let i=start+14;i+7<=end;i+=7){
 const scores=assets.map(a=>score(data[a],i,k))
 const order=assets.map((_,j)=>j).sort((a,b)=>scores[b]-scores[a]||a-b)
 const ic=[1,3,7].map(h=>{
 const forward=assets.map(a=>data[a][i+h].p/data[a][i].p-1)
 return corr(rank(scores),rank(forward))})
 const legs=order.flatMap((j,r)=>{
 const sign=k===4?1:r<2?1:r>=4?-1:0
 if(!sign)return []
 const symbol=assets[j],bars=data[symbol],p=bars[i].p,q=bars[i+7].p
 const gross=sign*(q-p)*10000/p,fee=5*(1+q/p),slip=2*(1+q/p)
 const funding=-sign*sum(bars.slice(i,i+7).map(t=>t.cash))*10000/p
 const net=gross-fee-slip+funding
 return [{symbol,sign,score:scores[j],p,q,gross,fee,slip,funding,afterFee:gross-fee,afterSlip:gross-fee-slip,net,stress:net-slip}]
 })
 const net=avg(legs.map(x=>x.net))!,stress=avg(legs.map(x=>x.stress))!
 windows.push({date:calendar[i],exit:calendar[i+7],ic,legs,net,stress})
 }
 const x=windows.map(w=>w.net),n=x.length
 const collected=windows; const ic=[0,1,2].map(i=>avg(collected.flatMap(w=>w.ic[i]===null?[]:[w.ic[i]!])))
 let seed=20261214
 const mc=Array.from({length:1000},()=>{
 let total=0
 for(let j=0;j<n;j+=3){
 seed=(Math.imul(1664525,seed)+1013904223)>>>0
 const p=Math.floor(seed/4294967296*n)
 for(let t=0;t<3&&j+t<n;t++)total+=x[(p+t)%n]
 }
 return total/n
 }).sort((a,b)=>a-b)
 let v=0,peak=0,dd=0
 const path=[0,...x.map(y=>{v+=y;peak=Math.max(peak,v);dd=Math.max(dd,peak-v);return v})]
 const net=avg(x)!,stress=avg(windows.map(w=>w.stress))!
 return {k,name:names[k],windows,path,n,net,stress,ic,low:n>=3?mc[25]:null,high:n>=3?mc[974]:null,dd,positive:100*x.filter(a=>a>0).length/n,status:k===4?'对照':net<=0||stress<=0?'淘汰':n<50?'样本不足':mc[25]<=0?'区间跨零':'待分段复核'}
}
export function portfolio(runs:ReturnType<typeof experiment>[],weights:number[]){
 if(!weights.some(x=>x>0)||weights.some(x=>x<0||!Number.isFinite(x)))return null
 const total=sum(weights),w=weights.map(a=>a/total)
 const x=runs[0].windows.map((_,j)=>sum(runs.map((r,i)=>w[i]*r.windows[j].net)))
 const mu=avg(x)!,variance=avg(x.map(v=>(v-mu)**2))!
 const contribution=runs.map((r,i)=>variance?w[i]*avg(r.windows.map((v,j)=>(v.net-r.net)*(x[j]-mu)))!/variance:null)
 const correlation=runs.map(r=>runs.map(s=>corr(r.windows.map(a=>a.net),s.windows.map(a=>a.net))))
 return {mu,variance,contribution,correlation,w,stress:sum(runs.map((r,i)=>w[i]*r.stress)),worst:Math.min(...x),allLoss:x.filter((_,j)=>runs.every((r,i)=>!w[i]||r.windows[j].net<0)).length}
}

