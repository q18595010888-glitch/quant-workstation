from pathlib import Path
import subprocess, hashlib, concurrent.futures,sys
root=Path(__file__).resolve().parents[2]/'archive150'
root.mkdir(exist_ok=True)
def get(url):
    p=root/(('mark' if 'markPriceKlines' in url else url.split('/')[4])+'-'+url.split('/')[-1])
    def read(u):
        return subprocess.check_output(['curl.exe','-fsS','--max-time','25','--retry','2',u])
    c=p.with_suffix('.zip.CHECKSUM')
    if not c.exists(): c.write_bytes(read(url+'.CHECKSUM'))
    digest=c.read_text().split()[0]
    if not p.exists():
        b=read(url)
        if hashlib.sha256(b).hexdigest()!=digest:raise ValueError(url)
        p.write_bytes(b)
    if hashlib.sha256(p.read_bytes()).hexdigest()!=digest:raise ValueError(p)
urls=[]
for year in range(2023,2027):
 for month in range(1,13):
    m=f'{year}-{month:02}'
    if m>='2026-07':break
    for s in ['BTCUSDT','ETHUSDT']:
        for part in ['spot/monthly/klines','futures/um/monthly/klines','futures/um/monthly/fundingRate']:
            suffix=f'{s}-fundingRate-{m}' if 'funding' in part else f'1h/{s}-1h-{m}'
            urls.append(f'https://data.binance.vision/data/{part}/{s}/{suffix}.zip')
if __name__=='__main__':
    with concurrent.futures.ThreadPoolExecutor(5) as pool:
        list(pool.map(get,urls))
    print('verified',len(urls))
