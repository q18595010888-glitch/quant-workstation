from pathlib import Path
# Source generator. The standalone generated replay file is the reproducible artifact.
p=Path(__file__).with_name('session207.py')
s=p.read_text(encoding='utf8').replace('研究07','研究08').replace('sessions207','sessions208')
s=s.replace(" for date,h in a.groupby(dt.normalize()):"," busy={}\n for date,h in a.groupby(idx.floor('24h' if kind=='C' else '8h')):")
s=s.replace("    ii=ii[np.isin(z[ii],['加密全天','正盘'])]","")
s=s.replace("        t=e\n        while t<len(ii) and v[t]<=0:t+=1\n        if t>=len(ii):","        if busy.get(rule,-1)>=ii[j]:return\n        t=ii[e]\n        while t<len(a) and a.volume.iloc[t]<=0:t+=1\n        if t>=len(a):")
s=s.replace('p,x=o[j],o[t]','busy[rule]=t; p,x=o[j],a.open.iloc[t]').replace('idx[ii[t]]','idx[t]').replace("if t==e else","if t==ii[e] else").replace("48*(1+","80*(1+")
s=s.replace("t=pd.DataFrame(groups)",'''allrows=pd.DataFrame(rows)
by=allrows.groupby(['rule','symbol','session']).agg(n=('net','size'),gross=('gross','mean'),afterFee=('afterFee','mean'),afterSlip=('afterSlip','mean'),funding=('funding','mean'),net=('net','mean'),stress=('stress','mean'),positive=('net',lambda x:(x>0).mean()))
full=[(r['rule'],r['symbol'],h) for r in groups for h in (['加密全天'] if r['rule'][0]=='C' else ['正盘','非正盘','周末','节假日'])]
by=by.reindex(pd.MultiIndex.from_tuples(full,names=by.index.names)).reset_index()
by['n']=by.n.fillna(0).astype(int)
by.to_csv(out/'分时段.csv',index=False,encoding='utf-8-sig')
(repo/'src/suite/hours208.json').write_text(by.to_json(orient='records',force_ascii=False),encoding='utf8')
t=pd.DataFrame(groups)''')
s=s.replace('    quality.append','    quality.append')
p.with_name('replay208.py').write_text(s,encoding='utf8')
