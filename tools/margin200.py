from panel200 import repo,series,daily,pd,np,json
data=json.loads((repo/'src/suite/daily150.json').read_text())
rows=[]
for asset in ['BTC','ETH']:
 z,high,cash=series(asset)
 dates={x['date']:x for x in data[asset]}
 for rule in ['持续对冲','正费持有']:
    j=None
    for i in range(7,len(daily)):
        want=i<len(daily)-1 and (rule=='持续对冲' or z.rate.iloc[i-7:i].sum()>0)
        if want and j is None:j=i
        if want or j is None:continue
        b,e=daily[j]+pd.Timedelta(hours=1),daily[i]+pd.Timedelta(hours=1)
        p,q=z.p.iloc[j],z.p.iloc[i]
        spot,exitSpot=[dates[str(t.date())]['q'] for t in (b,e)]
        idx=high.index[(high.index>=b)&(high.index<e)]
        f=cash.loc[idx]
        cumulative=f.cumsum()
        need=(high.loc[idx]-p+p*.0007-cumulative+f.clip(lower=0))/p
        need.loc[e]=(q-p+(p+q)*.0007-cumulative.iloc[-1])/p
        risk=need[need>=1]
        gross=(exitSpot-spot+p-q)*10000/spot
        funding=f.sum()*10000/spot
        net=gross+funding-((spot+exitSpot)*12+(p+q)*7)/spot
        rows.append(dict(asset=asset,rule=rule,entry=str(b),exit=str(e),spot=spot,perp=p,exitSpot=exitSpot,exitPerp=q,peak=float(need.max()),at=str(need.idxmax()),first=str(risk.index[0]) if len(risk) else '',gross=gross,funding=funding,net=net))
        j=None
(repo/'src/suite/margin200.json').write_text(json.dumps(rows,allow_nan=False),encoding='utf8')
for x in rows:
 if x['first']:print(x['asset'],x['entry'],x['first'],round(x['peak'],2))
