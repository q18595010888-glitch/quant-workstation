from archive150 import root,subprocess
import json
for s in ['BTCUSDT','ETHUSDT']:
 t=1672531200000
 while t<1782864000000:
    p=root/f'{s}-{t}.json'
    if not p.exists():
        url=f'https://fapi.binance.com/fapi/v1/fundingRate?symbol={s}&startTime={t}&endTime=1782863999999&limit=1000'
        b=subprocess.check_output(['curl.exe','-fsS','--retry','2','--max-time','20',url])
        assert isinstance(json.loads(b),list)
        p.write_bytes(b)
    rows=json.loads(p.read_bytes())
    if not rows:break
    print(s,len(rows),sum(bool(x.get('markPrice')) for x in rows))
    assert rows[-1]['fundingTime']>=t
    t=rows[-1]['fundingTime']+1
    if len(rows)<1000:break
