from pathlib import Path
import numpy as np,pandas as pd,json
repo=Path(__file__).resolve().parents[1]
root=repo.parent
out=root.parent/'outputs'/'净期望研究08'
out.mkdir(exist_ok=True)
idx=pd.date_range('2026-07-01','2026-12-13',inclusive='left',freq='min',tz='UTC')
syms='BTCUSDT ETHUSDT SKHYNIXUSDT SAMSUNGUSDT NVDAUSDT SOXLUSDT'.split()
def zones(s):
    if s in syms[:2]:return np.full(len(idx),'加密全天'),idx
    kr=s in syms[2:4]
    dt=idx.tz_localize(None)+pd.to_timedelta(9 if kr else np.where(idx<pd.Timestamp('2026-11-01 06:00Z'),-4,-5),unit='h')
    md=dt.month*100+dt.day; tm=dt.hour*60+dt.minute
    begin=np.where(md==1119,600,540) if kr else 570
    end=begin+390 if kr else np.where(md==1127,780,960)
    return np.select([md.isin([717,817,924,925,1005,1009] if kr else [703,907,1126]),dt.weekday>=5,(tm>=begin)&(tm<end)],['节假日','周末','正盘'],default='非正盘'),dt
rows=[];groups=[];quality=[];daily=[];skips=[]
rng=np.random.default_rng(207)
for s in syms:
 a=pd.concat([pd.read_csv(p) for dr in ('early','data','dec') for p in sorted((root/dr).glob(s+'-1m-2026-*.zip'))])
 a.index=pd.to_datetime(a.open_time,unit='ms',utc=True)
 a=a.loc[idx]
 assert a.index.equals(idx)
 f=pd.DataFrame(json.loads((root/'cashflows'/(s+'-1782864000000.json')).read_text(encoding='utf-8-sig'))).sort_values('fundingTime')
 ft=pd.to_datetime(f.fundingTime,unit='ms',utc=True)
 rates=f.fundingRate.astype(float);cash=rates*f.markPrice.astype(float)
 assert ft.is_unique and cash.notna().all() and (f.markPrice.astype(float)>0).all()
 z,dt=zones(s)
 kind='C' if s in syms[:2] else 'K' if s in syms[2:4] else 'U'
 for label in np.unique(z):
    mask=z==label
    quality.append(dict(symbol=s,session=label,minutes=int(mask.sum()),zero=int((mask&(a.volume.to_numpy()<=0)).sum())))
 B=P=np.nan
 busy={}
 for date,h in a.groupby(idx.floor('24h' if kind=='C' else '8h')):
    ii=idx.get_indexer(h.index)

    if not len(ii):continue
    o,c,l,h,v,b,q=[a[k].to_numpy()[ii] for k in ('open','close','low','high','volume','taker_buy_volume','quote_volume')]
    O=o[0];C=lambda k:c[k-1];V=lambda k:q[:k].sum()/v[:k].sum() if v[:k].sum()>0 else np.nan
    H=lambda k:h[:k].max();L=lambda k:l[:k].min();F=lambda k:2*b[:k].sum()-v[:k].sum()
    def R(k):
        time=idx[ii[k]]
        mask=(ft<time)&(ft>=time-pd.Timedelta(days=1))
        return rates[mask].sum() if mask.any() and time>=idx[0]+pd.Timedelta(days=1) else np.nan
    def test(no,k,e,fn):
        rule=kind+str(no)
        if len(ii)<=e:return
        d=np.sign(fn())
        if not np.isfinite(d) or not d:return
        j=k+1
        if min(v[0],v[k-1],v[j])<=0:
            skips.append(dict(rule=rule,symbol=s,at=idx[ii[j]],reason='零成交信号或入场'));return
        if busy.get(rule,-1)>=ii[j]:return
        t=ii[e]
        while t<len(a) and a.volume.iloc[t]<=0:t+=1
        if t>=len(a):
            skips.append(dict(rule=rule,symbol=s,at=idx[ii[j]],reason='缺退出'));return
        busy[rule]=t; p,x=o[j],a.open.iloc[t];gross=d*(x/p-1)*10000;fee=5*(1+x/p);slip=2*(1+x/p)
        fund=-d*cash[(ft>idx[ii[j]])&(ft<=idx[t])].sum()*10000/p
        net=gross-fee-slip+fund
        rows.append(dict(rule=rule,symbol=s,session=z[ii[j]],signal=idx[ii[k]],entry=idx[ii[j]],exit=idx[t],side=int(d),price=p,exitPrice=x,reason='到时' if t==ii[e] else '延至有量',gross=gross,fee=fee,afterFee=gross-fee,slip=slip,afterSlip=gross-fee-slip,funding=fund,net=net,stress=net-slip))
    if kind=='U':
        test(1,15,180,lambda:(C(15)-O) if (O-P)*(C(15)-O)<0 else 0)
        test(2,30,360,lambda:C(30)-O)
        test(3,150,300,lambda:V(150)-C(150))
        test(4,300,385,lambda:C(300)-C(180))
        test(5,60,240,lambda:F(60) if F(60)*(C(60)-O)<0 else 0)
        test(6,10,120,lambda:O-P if (O-P)*(P-B)>0 else 0)
        test(7,90,270,lambda:int(L(90)<L(30))-int(H(90)>H(30)) if L(30)<C(90)<H(30) else 0)
        test(8,240,375,lambda:O-C(120) if (C(120)-O)*(C(240)-C(120))>0 else 0)
    if kind=='K':
        test(1,30,210,lambda:O-P if (O-P)*(C(30)-O)>0 else 0)
        test(2,15,150,lambda:B-P)
        test(3,45,180,lambda:int(min(O,C(45))-L(45)>abs(O-C(45)))-int(H(45)-max(O,C(45))>abs(O-C(45))))
        test(4,120,300,lambda:C(120)-V(120) if (C(60)-V(60))*(C(120)-V(120))<0 else 0)
        test(5,240,360,lambda:F(240)-F(180))
        test(6,330,380,lambda:V(330)-C(330))
        test(7,150,285,lambda:C(150)-C(90) if (C(90)-O)*(C(150)-C(90))<0 else 0)
        test(8,270,375,lambda:P-B if (P-B)*(C(270)-O)>0 else 0)
    if kind=='C':
        test(1,480,900,lambda:O-C(480))
        test(2,900,1380,lambda:C(480)-O if (C(480)-O)*(C(900)-C(480))>0 else 0)
        test(3,30,720,lambda:-R(30))
        test(4,360,1080,lambda:V(360)-C(360) if date.weekday()>=5 else 0)
        test(5,720,1200,lambda:F(720)-F(360) if F(360)*(F(720)-F(360))<0 else 0)
        test(6,600,1320,lambda:int(C(600)>=.75*H(600)+.25*L(600))-int(C(600)<=.25*H(600)+.75*L(600)))
        test(7,180,960,lambda:P-B if (C(180)-O)*(P-B)<0 and abs(C(180)-O)<abs(P-B) else 0)
        test(8,960,1410,lambda:C(960)-O if R(960)*(C(960)-O)<0 else 0)
    B,P=(O,c[-1]) if min(v[0],v[-1])>0 else (np.nan,np.nan)
 for n in range(1,9):
    rule=kind+str(n)
    g=pd.DataFrame([x for x in rows if x['symbol']==s and x['rule']==rule])
    r=dict(rule=rule,symbol=s,n=len(g),status='无成交')
    if len(g):
        x=g.net.to_numpy();N=len(x)
        boot=x[((rng.integers(0,N,size=(5000,(N+2)//3,1))+np.arange(3))%N).reshape(5000,-1)[:,:N]].mean(1)
        lo,hi=np.percentile(boot,[2.5,97.5])
        adj=min(1.,80*(1+int((boot-x.mean()>=x.mean()).sum()))/5001)
        left=g[g.entry<pd.Timestamp('2026-09-22',tz='UTC')].net.mean();right=g[g.entry>=pd.Timestamp('2026-09-22',tz='UTC')].net.mean()
        fail=any(a['symbol']==s and a['rule']==rule and a['reason']=='缺退出' for a in skips) or (g.reason!='到时').any()
        status='淘汰' if x.mean()<=0 or g.stress.mean()<=0 else '证据不足' if N<50 or fail or lo<=0 or not(left>0 and right>0) or adj>=.05 else '待独立验证'
        r.update(**g[['gross','afterFee','afterSlip','funding','net','stress']].mean().to_dict(),positive=float((x>0).mean()),low=lo,high=hi,adjusted=adj,first=left,second=right,status=status)
    groups.append(r)
for name,items in [('逐笔',rows),('对照',groups),('时段质量',quality),('跳过',skips)]:
 pd.DataFrame(items).to_csv(out/(name+'.csv'),encoding='utf-8-sig',index=False)
allrows=pd.DataFrame(rows)
by=allrows.groupby(['rule','symbol','session']).agg(n=('net','size'),gross=('gross','mean'),afterFee=('afterFee','mean'),afterSlip=('afterSlip','mean'),funding=('funding','mean'),net=('net','mean'),stress=('stress','mean'),positive=('net',lambda x:(x>0).mean()))
full=[(r['rule'],r['symbol'],h) for r in groups for h in (['加密全天'] if r['rule'][0]=='C' else ['正盘','非正盘','周末','节假日'])]
by=by.reindex(pd.MultiIndex.from_tuples(full,names=by.index.names)).reset_index()
by['n']=by.n.fillna(0).astype(int)
by.to_csv(out/'分时段.csv',index=False,encoding='utf-8-sig')
(repo/'src/suite/hours208.json').write_text(by.to_json(orient='records',force_ascii=False),encoding='utf8')
t=pd.DataFrame(groups)
(repo/'src/suite/sessions208.json').write_text(t.to_json(orient='records',force_ascii=False),encoding='utf8')
print(len(rows),t.status.value_counts(),len(skips))
print(t.nlargest(5,'net')[['rule','symbol','n','net','stress','low','adjusted']])
