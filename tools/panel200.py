from archive200 import root,symbols,months,get
import pandas as pd,numpy as np,json
from pathlib import Path
repo=Path(__file__).resolve().parents[1]
hours=pd.date_range('2024-01-01','2026-12-01',freq='h',inclusive='left',tz='UTC')
daily=hours[::24]
def load(s,kind):
    suffix='fundingRate' if kind=='rate' else '1h'
    tag='mark' if kind=='mark' else 'futures'
    return pd.concat(pd.read_csv(root/f'{tag}-{s}-{suffix}-{m}.zip') for m in months)
def hourly(s,kind):
    t=load(s,kind)
    t.index=pd.to_datetime(t.open_time,unit='ms',utc=True)
    assert t.index.is_unique
    t=t.reindex(hours)
    for day in t.index[t.open.isna()].normalize().unique():
        folder='markPriceKlines' if kind=='mark' else 'klines'
        key=f'{s}-1m-{day.date()}.zip'
        get(f'https://data.binance.vision/data/futures/um/daily/{folder}/{s}/1m/{key}')
        patch=pd.read_csv(root/(('mark-' if kind=='mark' else 'futures-')+key))
        patch.index=pd.to_datetime(patch.open_time,unit='ms',utc=True)
        assert len(patch)==1440 and patch.index.is_unique
        agg=dict(open='first',high='max',low='min',close='last')
        if kind!='mark':agg.update(volume='sum',quote_volume='sum')
        t=t.fillna(patch.resample('h').agg(agg))
    assert t.open.notna().all() and t.high.notna().all()
    return t
def series(a):
    s=a+'USDT'
    x=hourly(s,'perp');m=hourly(s,'mark')
    f=load(s,'rate')
    f.index=pd.to_datetime(f.calc_time,unit='ms',utc=True).dt.floor('h')
    assert f.index.is_unique and len(f)==len(hours)//8 and f.index.equals(hours[::8])
    rate=f.last_funding_rate.reindex(hours,fill_value=0)
    cash=rate*m.open
    g=x.resample('24h')
    t=daily+pd.Timedelta(hours=1)
    z=pd.DataFrame(dict(o=g.open.first(),c=g.close.last(),volume=g.quote_volume.sum(),p=x.open.loc[t].values,rate=rate.resample('24h').sum(),cash=cash.resample('24h',offset='1h').sum().loc[t].values))
    assert (x.volume.loc[t]>0).all() and z.notna().all().all()
    print(a,len(z),len(f))
    return z,m.high,cash
if __name__=='__main__':
 out={}
 for a in symbols:
    z,_,_=series(a)
    out[a]=[dict(date=str(i.date()),**v.to_dict()) for i,v in z.iterrows()]
 (repo/'src/suite/panel200.json').write_text(json.dumps(out,allow_nan=False),encoding='utf8')

