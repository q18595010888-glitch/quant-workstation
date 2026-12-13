/** 与 electron/allowlist.cjs 保持一致。渲染进程用这一份。 */
export function allowedMarketUrl(url: string): boolean {
  let u: URL;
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
