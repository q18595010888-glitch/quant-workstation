import json,numpy as np,pandas as pd
from pathlib import Path
root=Path(__file__).resolve().parents[1]
out=root.parents[1]/'outputs'/'净期望研究05'
out.mkdir(exist_ok=True)
rows=[]
for asset,raw in json.loads((root/'src/suite/daily150.json').read_text()).items():
    x=pd.DataFrame(raw)
    assert x.ok.all()
    history=[]
    for i in range(7,len(x)-1):
        r=x.close[i-1]/x.open[i-7]-1
        d=np.sign(r)
        v=[d*(x.close[i-1]/x.open[i-3]-1),abs(r),d*x.rate[i-7:i].sum()]
        pred=None
        # The previous day's 01:00 entry has not yet closed at today's 00:00.
        if len(history)>=181:
            z=np.array(history[-181:-1])
            u=z[:,:3];y=z[:,3]
            mu=u.mean(0);std=np.maximum(u.std(0),1e-10)
            a=(u-mu)/std
            coef=np.linalg.solve(a.T@a+10*np.eye(3),a.T@(y-y.mean()))
            pred=y.mean()+((np.array(v)-mu)/std)@coef
        p=x.p[i];q=x.p[i+1]
        gross=10000*d*(q-p)/p
        fee=5*(1+q/p);slip=2*(1+q/p);fund=-d*x.cash[i]*10000/p
        net=gross-fee-slip+fund if d else 0
        if pred is not None and d:
            rows.append(dict(asset=asset,signal=x.date[i]+' 00:00',entry=x.date[i]+' 01:00',exit=x.date[i+1]+' 01:00',direction=d,inPrice=p,outPrice=q,reason='24h',pred=pred,take=pred>0,gross=gross,fee=fee,slip=slip,funding=fund,net=net,stress=net-slip))
        history.append(v+[net])
df=pd.DataFrame(rows)
df.to_csv(out/'配对实验.csv',index=False,encoding='utf-8-sig')
for asset,a in df.groupby('asset'):
    for name,g in [('base',a),('ridge',a[a['take']])]:
        print(asset,name,len(g),g.net.mean(),g.stress.mean(),g.net.sum()/len(a))
