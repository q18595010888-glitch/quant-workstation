from panel200 import hourly,series
from study230 import np,pd,src,write,json
rows=[];summary=[]
for asset in ['BTC','ETH']:
 a=hourly(asset+'USDT','perp')
 _,_,cash=series(asset)
 bars=a.resample('3h').agg(dict(open='first',high='max',low='min',close='last'))
 assert bars.notna().all().all() and (a.volume>=0).all() and (a.groupby(a.index.year).volume.last()>0).all()
 h,l,c,o=bars.high,bars.low,bars.close,bars.open
 atr=(np.maximum(h,c.shift())-np.minimum(l,c.shift())).rolling(14).mean().shift()
 z=np.maximum(c.rolling(21).max()-l.rolling(21).min(),h.rolling(21).max()-c.rolling(21).min()).shift()
 for rule,d in [('DT',np.where(c>o+.71*z,1,np.where(c<o-.67*z,-1,0))),('VS',np.where(abs(c.diff())>2*atr,np.sign(c.diff()),0))]:
  sig=pd.Series(d,index=c.index).shift().reindex(a.index).fillna(0)
  risk=atr.shift().reindex(a.index)
  for year in [2024,2025,2026]:
   sub=a.loc[str(year)]
   batch=[];side=0
   for t,v in sub.iterrows():
    def close(p,why):
     gross=qty*side*(p-entry)*10000
     cost=qty*(p+entry)*7
     batch.append(dict(asset=asset,rule=rule,year=year,start=start,end=t,reason=why,side=side,entry=entry,exit=p,weight=entry*qty,gross=gross,cost=cost,funding=fund,net=gross+fund-cost,stress=gross+fund-2*cost))
    if side:fund-=cash.at[t]*side*qty*10000
    if v.volume<=0:continue
    if side:
     if t==sub.index[-1] or sig.at[t]==-side or side*(v.open-stop)<=0:
      close(v.open,'期末' if t==sub.index[-1] else '跳空' if side*(v.open-stop)<=0 else '换向');side=0
    if not side and sig.at[t] and t!=sub.index[-1] and risk.at[t]>0:
     side=sig.at[t];start=t;entry=v.open;fund=0
     stop=entry-side*2*risk.at[t];qty=min(1/entry,.02/(2*risk.at[t]))
    if side and (v.low<=stop if side>0 else v.high>=stop):
     close(stop,'止损');side=0
   rows.extend(batch)
   summary.append(dict(asset=asset,rule=rule,year=year,n=len(batch),withoutBest=sum(r['stress'] for r in batch)-max([r['stress'] for r in batch],default=0),net=sum(r['net'] for r in batch),stress=sum(r['stress'] for r in batch),stops=sum(r['reason'] in ('止损','跳空') for r in batch)))
write('外部思路逐笔',rows)
write('外部思路年度',summary)
(src/'extra230.json').write_text(json.dumps(summary,allow_nan=False),encoding='utf8')
