from pathlib import Path
import json,numpy as np,pandas as pd
repo=Path(__file__).resolve().parents[1]
root=repo.parent
out=root.parent/'outputs'/'净期望研究09'
out.mkdir(exist_ok=True)
src=repo/'src/suite'
def load(n):return json.loads((src/(n+'.json')).read_text(encoding='utf8'))
def write(n,x):pd.DataFrame(x).to_csv(out/(n+'.csv'),index=False,encoding='utf-8-sig')
def corr(a,b):
 a=np.ravel(a);b=np.ravel(b)
 if np.std(a)*np.std(b)<1.e-16:return 0.
 return float(np.corrcoef(a,b)[0,1])
def metric(x,y):
 x=np.asarray(x);n=len(x);eq=np.r_[0,x.cumsum()]
 b=max(1,min(4,n//5))
 rng=np.random.default_rng(230)
 low,high=np.quantile(x[(rng.integers(n,size=(1500,(n+b-1)//b,1))+np.arange(b)) .reshape(1500,-1)[:,:n]%n].mean(1),[.025,.975])
 return dict(n=n,active=int(np.count_nonzero(x)),avg=x.mean(),stress=np.mean(y),total=x.sum(),dd=(np.maximum.accumulate(eq)-eq).max(),low=low,high=high)
def rank(v):return pd.DataFrame(v).rank(axis=1).to_numpy()-(v.shape[1]+1)/2
def norm(w):return w/np.maximum(1,np.abs(w).sum(1,keepdims=True))
def pair(v):return norm(np.sign(rank(v))*(np.abs(rank(v))>=1.5))
def ic(x,y):
 a,b=rank(x),rank(y)
 return (a*b).sum(1)/np.maximum(1,np.sqrt((a*a).sum(1)*(b*b).sum(1)))
def run(label,times,weights,legs,cost,train,val,test,factors=None):
 # All arrays are ordered by decision time. Purge one full window at each boundary.
 ids=list(weights)
 w=np.array(list(weights.values()))
 assert np.isfinite(w).all() and np.max(abs(w).sum(2))<=1.00001
 def pnl(z,r):
  gross=(z*legs[r]).sum(-1)
  fees=(abs(z)*cost[r]).sum(-1)
  return gross-fees,gross-2*fees
 x,y=pnl(w,slice(None))
 assert np.isfinite(x+y).all()
 write(label+'逐窗',[dict(time=t,rule=k,net=x[i,j],stress=y[i,j],cost=x[i,j]-y[i,j],weights=' '.join(map(str,w[i,j]))) for i,k in enumerate(ids) for j,t in enumerate(times)])
 folds=[];parts=[];mine=[];logs=[];starts=train+val+2
 if factors:
  ranks={k:rank(v) for k,v in factors.items()}
  ics={k:ic(v,legs) for k,v in factors.items()}
 for j in range(starts,len(times),test):
  a=slice(j-val-train-2,j-val-2);b=slice(j-val-1,j-1);c=slice(j,min(j+test,len(times)))
  chosen=[];wt=np.zeros(len(ids))
  for i in np.argsort(-y[:,a].mean(1),kind='stable'):
   if y[i,a].mean()<=0 or np.count_nonzero(x[i,a])<12 or y[i,b].mean()<=0 or np.std(x[i,a])<1e-8:continue
   if any(abs(corr(x[i,a],x[k,a]))>=.65 for k in chosen):continue
   if factors and sum(ids[k][0]==ids[i][0] for k in chosen)>=2:continue
   chosen.append(i)
   if len(chosen)==4:break
  if chosen:
   inv=1/x[chosen,a].std(1)
   wt[chosen]=np.minimum(.35,inv/inv.sum())
  z=wt@x[:,c];p=wt@y[:,c]
  parts.append([z,p])
  fold=dict(start=times[j],end=times[c.stop-1],training=times[a.start],validation=times[b.start],allocation={ids[i]:wt[i] for i in chosen},cash=1-wt.sum(),**metric(z,p))
  fold['contributions']=[dict(name=ids[i],weight=wt[i],train=y[i,a].mean(),valid=y[i,b].mean(),net=wt[i]*x[i,c].sum(),stress=wt[i]*y[i,c].sum()) for i in chosen]
  for i,k in enumerate(ids):logs.append(dict(start=times[j],rule=k,train=y[i,a].mean(),validation=y[i,b].mean(),weight=wt[i],**metric(x[i,c],y[i,c])))
  if factors:
   means={k:v[a].mean() for k,v in ics.items()}
   picks={}
   for k in sorted(means,key=lambda k:-abs(means[k])):
    if abs(means[k])<.03 or any(abs(corr(ranks[k][a],ranks[h][a]))>=.7 for h in picks):continue
    picks[k]=np.sign(means[k])
    if len(picks)==4:break
   fold['ic']=[dict(name=k,train=v[a].mean(),valid=v[b].mean(),test=v[c].mean(),sign=picks.get(k,0)) for k,v in ics.items()]
   signal=pair(sum(ranks[k]*d for k,d in picks.items())) if len(picks)>=2 else np.zeros_like(legs)
   score=pnl(signal[b],b)[1].mean()
   u,v=pnl(signal[c]*(score>0),c)
   mine.append([u,v])
   fold['model']=dict(validation=score,selected=len(picks),**metric(u,v))
  folds.append(fold)
 write(label+'分折',logs)
 portfolio=np.concatenate(parts,axis=1)
 results=[]
 for i,k in enumerate(ids):
  m=metric(x[i,starts:],y[i,starts:])
  bad=sum(v['stress']<=0 for v in logs if v['rule']==k)
  results.append(dict(name=k,bad=bad,state='淘汰' if m['stress']<=0 else '证据不足' if bad or m['active']<50 or m['low']<=0 else '待复核',**m))
 write(label+'汇总',results)
 paths=dict(time=times[starts:],net=portfolio[0],stress=portfolio[1])
 model=None
 if mine:
  m=np.concatenate(mine,axis=1);model=metric(*m)
  paths.update(model=m[0],modelStress=m[1])
  write('因子筛选',[dict(start=f['start'],**v) for f in folds for v in f['ic']])
 write(label+'组合',paths)
 return dict(label=label,results=results,folds=folds,portfolio=metric(*portfolio),model=model,curve=portfolio[0].cumsum().tolist(),matrix=[[round(corr(v,u),3) for u in x[:,starts:]] for v in x[:,starts:]])
def crypto():
 data=load('panel200')
 def df(k):return pd.DataFrame({s:[d[k] for d in r] for s,r in data.items()})
 days=[d['date'] for d in data['BTC']]
 ix=np.arange(60,len(days)-7,7)
 def prev(v):return v.iloc[ix-1].to_numpy()
 close=df('c');r=close.pct_change();vol=df('volume');rate=df('rate')
 def mom(n):return prev(close.pct_change(n))
 def risk(n):return prev(r.rolling(n).std())
 def ma(n):return prev(close.rolling(n).mean())
 def carry(n):return prev(rate.rolling(n).sum())
 p=df('p').values
 cash=df('cash').rolling(7).sum().values[ix+6]
 ratio=p[ix+7]/p[ix]
 legs=(ratio-1-cash/p[ix])*1e4;cost=(1+ratio)*7
 m,m7,m28,m56=mom(1),mom(7),mom(28),mom(56)
 sd,slow=risk(7),risk(28)
 flow=prev(vol.rolling(7).mean()/vol.rolling(28).mean())
 c=prev(close);f=carry(7);eff=m28/prev(abs(r).rolling(28).sum())
 trend=np.sign(m28);rev=-np.sign(m);safe=sd<slow
 spot=load('daily150')
 basis=np.zeros_like(m)
 for k in ['BTC','ETH']:
  past={d['date']:d for d in spot[k]}
  for j,t in enumerate(ix):
   d=past[days[t-1]]
   if d['ok']:basis[j,list(data).index(k)]=d['p']/d['q']-1
 def br(n):
  return (c>prev(close.shift().rolling(n).max())).astype(float)-(c<prev(close.shift().rolling(n).min())).astype(float)
 def vote(*args):return pair(sum(rank(i) for i in args))
 W={
 'T1 均线排列':np.sign(ma(7)-ma(28))*(np.sign(ma(7)-ma(28))==np.sign(ma(28)-ma(56))),
 'T2 趋势回撤':trend*(m7*trend<0),
 'T3 平滑斜率':np.sign(ma(14)-prev(close.rolling(14).mean().shift(14))),
 'T4 高效率趋势':trend*(abs(eff)>.28),
 'T5 趋势加速':trend*((m7-m28/4)*trend>0),
 'T6 长周期风险缩放':np.sign(m56)/slow,
 'F1 拥挤逆向':-np.sign(f)*(abs(f)>.003),
 'F2 费率突变':-np.sign(carry(1)-f/7)*(abs(carry(1)-f/7)>.0003),
 'F3 顺势收息':trend*(trend*f<0),
 'F4 期现偏离反向':-np.sign(basis)*(abs(basis)>.0005),
 'F5 基差费率共振':-np.sign(basis)*(basis*f>0),
 'R1 剔除近期动量':pair(m56-m7),
 'R2 风险调整强弱':pair(m28/slow),
 'R3 相对反转':pair(-m),
 'R4 量能扩张':pair(flow),
 'R5 费率分化':pair(-carry(14)),
 'R6 趋势效率':pair(eff),
 'V1 压缩突破':br(14)*safe,
 'V2 扩张突破':br(28)*(sd>slow*1.25),
 'V3 带宽突破':np.sign(c-ma(20))*(abs(c-ma(20))>2*prev(close.rolling(20).std())),
 'V4 放量新高低':br(20)*(flow>1.2),
 'E1 日冲击修复':rev*(abs(m)>2*slow),
 'E2 周超调':-np.sign(m7)*(abs(m7)>4*slow),
 'E3 放量反转':rev*(prev(vol/vol.rolling(28).mean())>2),
 'E4 拥挤逆转':rev*(m*f>0)*(abs(f)>.002),
 'E5 连续超跌修复':(prev((r<0).rolling(4).sum())==4)*1.,
 'M1 强弱与低波':vote(m28,-slow),
 'M2 反转与费率':vote(-m,-f),
 'M3 量价效率':vote(flow,eff,m7),
 'M4 长短一致':vote(m56,m28,m7,-sd)}
 factors=dict(周动量=m7,月动量=m28,双月动量=m56,日反转=-m,低波=-slow,波动变化=sd/slow,低资金费=-f,费率变化=carry(1)-f/7,量能比=flow,路径效率=eff,风险调整动量=m28/slow,均线距离=c/ma(28)-1)
 return run('六币周频',[days[t] for t in ix],{k:norm(w) for k,w in W.items()},legs,cost,52,13,13,factors)
def stock():
 idx=pd.date_range('2026-07-01','2026-12-13',inclusive='left',freq='min',tz='UTC')
 assets=['NVDAUSDT','SOXLUSDT','SKHYNIXUSDT','SAMSUNGUSDT']
 signals=[];available=[];ret=[];cost=[];issues=[]
 for s in assets:
  a=pd.concat([pd.read_csv(p) for dr in ('early','data','dec') for p in sorted((root/dr).glob(s+'-1m-2026-*.zip'))])
  a.index=pd.to_datetime(a.open_time,unit='ms',utc=True)
  a=a.loc[idx];assert a.index.equals(idx)
  f=pd.DataFrame(json.loads((root/'cashflows'/(s+'-1782864000000.json')).read_text(encoding='utf-8-sig'))).sort_values('fundingTime')
  ft=pd.to_datetime(f.fundingTime,unit='ms',utc=True)
  cash=np.r_[0,np.cumsum(f.fundingRate.astype(float)*f.markPrice.astype(float))]
  assert ft.is_unique and np.isfinite(cash).all()
  g=a.resample('8h')
  r=g.close.last()/g.open.first()-1
  v=g.volume.sum();flow=2*g.taker_buy_volume.sum()/v-1
  z=(flow-flow.shift().rolling(21).mean())/flow.shift().rolling(21).std()
  t=np.arange(24,len(r));times=r.index[t]
  wk=(times.weekday>=5);start=times.hour==0
  prev=r.values[t-1];tr=r.rolling(3).sum().values[t-1]
  u=z.values[t-1];side=np.sign(prev)
  signals.append(np.nan_to_num([side*wk,-side*(~wk),np.sign(tr)*(tr*prev<0),side*start,-side*(times.hour==16),np.sign(u)*(abs(u)>1.5)],nan=0.))
  entry=t*480+60;exit=t*480+420;ok=a.volume.values>0
  good=np.flatnonzero(ok)
  exit2=good[np.searchsorted(good,exit)]
  assert np.all(exit2<t*480+480)
  for i in np.where((exit!=exit2)|~ok[entry])[0]:issues.append(dict(symbol=s,time=times[i],skip=not ok[entry[i]],delay=exit2[i]-exit[i]))
  available.append(ok[entry])
  p=a.open.values;ratio=p[exit2]/p[entry]
  fund=lambda k:cash[ft.searchsorted(idx[k],side='right')]
  ret.append((ratio-1-(fund(exit2)-fund(entry))/p[entry])*1e4);cost.append(7*(1+ratio))
 write('股票成交异常',issues)
 W={k:norm(w)*np.array(available).T for k,w in zip(['S1 周末延续','S2 工作日回归','S3 跨段回撤','S4 UTC零点延续','S5 UTC十六点回归','S6 主动量死区'],np.stack(signals,axis=2))}
 return run('美韩八小时',list(times.strftime('%Y-%m-%d %H')),W,np.array(ret).T,np.array(cost).T,150,45,45)
if __name__=='__main__':
 report=[crypto(),stock()]
 (src/'study230.json').write_text(json.dumps(report,ensure_ascii=False,allow_nan=False,default=float),encoding='utf8')
