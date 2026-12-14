from archive150 import get,urls,concurrent
with concurrent.futures.ThreadPoolExecutor(5) as pool:
    list(pool.map(get,[s.replace('monthly/klines','monthly/markPriceKlines').replace('/1h/','/1h/') for s in urls if '/um/monthly/klines' in s]))
