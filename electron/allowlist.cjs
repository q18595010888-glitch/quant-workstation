/**
 * 只允许币安公开行情的 GET。订单、杠杆、保证金、listenKey 一律拒绝。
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
  const p = u.pathname.toLowerCase();
  const hostOk =
    (u.host === 'fapi.binance.com' && p.startsWith('/fapi/v1/')) ||
    (u.host === 'www.binance.com' &&
      (p.startsWith('/fapi/v1/') || p.startsWith('/bapi/futures/v1/friendly/future/common/brackets')));
  if (!hostOk) return false;
  const banned = ['order', 'batchorders', 'leverage', 'margintype', 'positionmargin', 'listenkey', 'userdata'];
  if (banned.some((b) => p.includes(b))) return false;
  if (u.username || u.password) return false;
  return true;
}

module.exports = { allowedMarketUrl };
