from archive150 import get
for asset in ('BTCUSDT','ETHUSDT'):
 for d in ('2023-02-24','2026-06-29'):
    get(f'https://data.binance.vision/data/futures/um/daily/markPriceKlines/{asset}/1m/{asset}-1m-{d}.zip')
