"""Run from repo, with original development archives under parent directory."""
from pathlib import Path
import pandas as pd
import json

root = Path(__file__).resolve().parents[2]
idx = pd.date_range('2026-07-01','2026-12-13',freq='min',inclusive='left',tz='UTC')
result = []
for asset in ['BTC','ETH']:
    s = asset+'USDT'
    bars = pd.concat(pd.read_csv(p) for folder in ['early','data','dec']
                     for p in sorted((root/folder).glob(s+'-1m-2026-*.zip')) if p.name[:len(s)+11] <= s+'-1m-2026-12')
    bars.index = pd.to_datetime(bars.open_time,unit='ms',utc=True)
    bars = bars.loc[idx]
    spot = pd.concat(pd.read_csv(p,header=None,usecols=[0,1,5]) for p in sorted(
        (root.parent/'outputs/净期望研究03/spot').glob(s+'-1m-2026-*.zip')))
    assert pd.to_datetime(spot[0],unit='us',utc=True).reset_index(drop=True).equals(pd.Series(idx))
    f = pd.DataFrame(json.loads((root/'cashflows'/(s+'-1782864000000.json')).read_text(encoding='utf-8-sig')))
    t = pd.to_datetime(f.fundingTime,unit='ms',utc=True)
    rate = f.fundingRate.astype(float)
    value = rate*f.markPrice.astype(float)
    for i in range(10080,len(idx)-4321,4320):
        j,k = i+1,i+4321
        assert min(*bars.volume.iloc[[j,k]], *spot[5].iloc[[j,k]])>0
        paid = value[(t>idx[j])&(t<=idx[k])]
        assert len(paid)>0
        result.append(dict(asset=asset, date=str(idx[i].date()),
            move=[bars.close.iloc[i-1]/bars.open.iloc[i-d*1440]-1 for d in (3,5,7)],
            start=bars.open.iloc[j],end=bars.open.iloc[k],spot=spot[1].iloc[j],exitSpot=spot[1].iloc[k],
            funding=paid.sum(),estimate=rate[(t>=idx[i-10080])&(t<idx[i])].sum()*30000/7))
(root/'current/src/suite/windows72.json').write_text(json.dumps(result,allow_nan=False),encoding='utf-8')
