from study230 import root,repo,src,pd,np,json,write
import subprocess
out=root.parent/'outputs'/'净期望研究10'
out.mkdir(exist_ok=True)
tmp=repo/'release'
tmp.mkdir(exist_ok=True)
idx=pd.date_range('2026-07-01','2026-12-13',inclusive='left',freq='min',tz='UTC')
assets='BTC ETH SAMSUNG SKHYNIX NVDA SOXL'.split()
buf={};prices={}
for asset in assets:
 s=asset+'USDT'
 a=pd.concat([pd.read_csv(p) for dr in ('early','data','dec') for p in sorted((root/dr).glob(s+'-1m-2026-*.zip'))])
 a.index=pd.to_datetime(a.open_time,unit='ms',utc=True)
 a=a.loc[idx];assert a.index.equals(idx)
 f=pd.DataFrame(json.loads((root/'cashflows'/(s+'-1782864000000.json')).read_text(encoding='utf-8-sig'))).sort_values('fundingTime')
 ft=pd.to_datetime(f.fundingTime,unit='ms',utc=True)
 rates=f.fundingRate.astype(float)
 assert ft.is_unique and (f.markPrice.astype(float)>0).all()
 money=np.r_[0,np.cumsum(rates*f.markPrice.astype(float))][ft.searchsorted(idx,side='right')]
 g=a.resample('15min').agg(dict(open='first',high='max',low='min',close='last',volume='sum',taker_buy_volume='sum'))
 g.columns=['o','h','l','c','v','tb']
 time=g.index+pd.Timedelta(minutes=15)
 g['t']=g.index.as_unit('ms').astype('int64')
 acc=np.r_[0,np.cumsum(rates)]
 g['rate']=acc[ft.searchsorted(time)]-acc[ft.searchsorted(time-pd.Timedelta(days=1))]
 buf[asset]=g.to_dict('records')
 prices[asset]=(a.open.to_numpy(),a.volume.to_numpy(),money)
(tmp/'bars240.json').write_text(json.dumps(buf,allow_nan=False))
subprocess.run(['node','scripts/research240.mjs'],cwd=repo,check=True)
orders=json.loads((tmp/'orders240.json').read_text())
rows=[];busy={}
for rule,i,n,group in orders:
 j=i*15+1;e=j+15*n
 if e>=len(idx) or j<busy.get((rule,group[0][0]),0) or any(prices[s][1][j]<=0 for s,d in group):continue
 while e<len(idx) and any(prices[s][1][e]<=0 for s,d in group):e+=1
 if e>=len(idx):continue
 busy[rule,group[0][0]]=e+1
 for s,d in group:
  p,v,f=prices[s]
  ratio=p[e]/p[j];cost=(ratio+1)*7;cash=-d*(f[e]-f[j])/p[j]*1e4
  net=d*(ratio-1)*1e4-cost+cash
  rows.append(dict(rule=rule,symbol=s,entry=idx[j],exit=idx[e],side=d,price=p[j],end=p[e],funding=cash,net=net,stress=net-cost))
df=pd.DataFrame(rows)
df.to_csv(out/'trades.csv',index=False)
summary=[]
for k,r in df.groupby('rule'):
 # equal weight legs when M04
 z=r.groupby('entry')[['net','stress']].mean() if k=='M04' else r.set_index('entry')
 test=z[z.index>=pd.Timestamp('2026-10-01',tz='UTC')]
 train=z[z.index<pd.Timestamp('2026-10-01',tz='UTC')]
 summary.append(dict(id=k,n=len(z),nTest=len(test),train=train.net.mean(),net=test.net.mean(),stress=test.stress.mean()))
pd.DataFrame(summary).to_csv(out/'summary.csv',index=False)
(src/'short240.json').write_text(pd.DataFrame(summary).to_json(orient='records'))
print(pd.DataFrame(summary).round(2))
