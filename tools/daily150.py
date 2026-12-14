from archive150 import root,Path
import pandas as pd,json
work=root.parent
days=pd.date_range('2023-01-01','2026-12-12',tz='UTC')
hours=pd.date_range(days[0],'2026-07-01 00:00+00:00',inclusive='left',freq='h')
out={}
for asset in ['BTC','ETH']:
 s=asset+'USDT'
 def history(kind):
    arrays=[]
    for p in sorted(root.glob(kind+'-'+s+'-1h-*.zip')):
        x=pd.read_csv(p,header=None,skiprows=int(kind!='spot'),usecols=[0,1,4,5])
        x.index=pd.to_datetime(x[0],unit='us' if x[0].iloc[0]>10**14 else 'ms',utc=True)
        arrays.append(x)
    z=pd.concat(arrays)
    assert z.index.is_unique
    return z.reindex(hours)
 m=history('mark')
 for path in root.glob('mark-'+s+'-1m-*.zip'):
    patch=pd.read_csv(path)
    patch.index=pd.to_datetime(patch.open_time,unit='ms',utc=True)
    m[1]=m[1].fillna(patch.open)
 v=history('futures')
 a=history('spot')
 for z in [m,v,a]: print(z[1].isna().sum(),z.index[z[1].isna()].floor("D").unique()[:15]);
 recent=pd.concat(pd.read_csv(p) for folder in ['early','data','dec'] for p in sorted((work/folder).glob(s+'-1m-2026-*.zip')))
 recent.index=pd.to_datetime(recent.open_time,unit='ms',utc=True)
 spot=pd.concat(pd.read_csv(p,header=None,usecols=[0,1,5]) for p in sorted((work.parent/'outputs/净期望研究03/spot').glob(s+'-1m-2026-*.zip')))
 spot.index=pd.to_datetime(spot[0],unit='us',utc=True)
 t=days+pd.Timedelta(hours=1)
 def combine(old,new,times):
    return pd.concat([old,new]).loc[times].to_numpy()
 p=combine(v[1],recent.open,t)
 q=combine(a[1],spot[1],t)
 ok=(combine(v[5],recent.volume,t)>0)&(combine(a[5],spot[5],t)>0)
 close=pd.concat([v[4].groupby(v.index.floor('D')).last(),recent.close.groupby(recent.index.floor('D')).last()]).loc[days]
 f=pd.concat(pd.read_csv(x) for x in sorted(root.glob('futures-'+s+'-fundingRate*.zip')) if x.stem[-7:]<'2026-07')
 f.index=pd.to_datetime(f.calc_time,unit='ms',utc=True)
 g=pd.DataFrame(json.loads((work/'cashflows'/(s+'-1782864000000.json')).read_text(encoding='utf-8-sig')))
 g.index=pd.to_datetime(g.fundingTime,unit='ms',utc=True)
 rates=pd.concat([f.last_funding_rate,g.fundingRate.astype(float)]).sort_index()
 marks=pd.concat([pd.Series(m[1].loc[f.index.floor('h')].values,index=f.index),g.markPrice.astype(float)]).sort_index()
 print(rates.index.is_unique,marks[marks.isna()].head(),marks.min(),len(f),len(g)); assert rates.index.is_unique and marks.notna().all() and (marks>0).all()
 cash=(marks*rates).resample('24h',offset='1h',closed='right').sum()
 assert (rates.resample('24h',offset='1h',closed='right').count().loc[t[:-1]]==3).all()
 # Funding known strictly before 00:00. Midnight settlements enter the next signal.
 daily=rates.resample('D').sum()
 opens=combine(v[1],recent.open,days)
 out[asset]=[dict(open=opens[i],date=str(d.date()),p=p[i],q=q[i],ok=bool(ok[i]),close=close.loc[d],rate=daily.loc[d],cash=cash.loc[t[i]] if i<len(days)-1 else 0) for i,d in enumerate(days)]
 print(asset,len(days),ok.sum(),len(f),len(g))
(work/'current/src/suite/daily150.json').write_text(json.dumps(out,allow_nan=False),encoding='utf8')


