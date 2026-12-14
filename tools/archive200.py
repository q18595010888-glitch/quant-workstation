from archive150 import get,root,concurrent
symbols='BTC ETH SOL XRP BNB DOGE'.split()
months=[f'{y}-{m:02}' for y in range(2024,2027) for m in range(1,13) if y!=2026 or m<12]
urls=[]
for a in symbols:
 s=a+'USDT'
 for m in months:
    for part in ['klines','markPriceKlines','fundingRate']:
        suffix=f'{s}-fundingRate-{m}' if part=='fundingRate' else f'1h/{s}-1h-{m}'
        urls.append(f'https://data.binance.vision/data/futures/um/monthly/{part}/{s}/{suffix}.zip')
if __name__=='__main__':
 with concurrent.futures.ThreadPoolExecutor(6) as pool:list(pool.map(get,urls))
 print('verified',len(urls))
