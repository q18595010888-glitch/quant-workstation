/**
 * 只允许币安公开行情和固定公开时间接口的 GET。订单、杠杆、保证金、listenKey 一律拒绝。
 * 渲染进程与主进程共用这一份。
 */
function allowedMarketUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password) return false;
  if (['https://api.binance.com/api/v3/time','https://www.okx.com/api/v5/public/time',
       'https://api.bybit.com/v5/market/time','https://api.exchange.coinbase.com/time'].includes(url)) return true;
  if (u.host !== 'fapi.binance.com' && u.host !== 'www.binance.com') return false;
  const paths = ['/fapi/v1/time', '/fapi/v1/ping', '/fapi/v1/exchangeInfo', '/fapi/v1/klines',
    '/fapi/v1/ticker/24hr', '/fapi/v1/depth', '/fapi/v1/fundingRate'];
  if (u.host === 'www.binance.com') paths.push('/bapi/futures/v1/friendly/future/common/brackets');
  if (!paths.includes(u.pathname)) return false;
  let valid = true;
  u.searchParams.forEach((_, key) => {
    if (!['symbol', 'interval', 'limit', 'startTime', 'endTime'].includes(key)) valid = false;
  });
  if (!valid) return false;
  return true;
}

module.exports = { allowedMarketUrl };
