export function logReturns(closes: number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const a = closes[i - 1];
    const b = closes[i];
    if (a > 0 && b > 0) out.push(Math.log(b / a));
  }
  return out;
}

/** 对齐到较短序列的尾部，最多取 160 个收益。样本太短则返回 null。 */
export function pearson(a: number[], b: number[]): number | null {
  const n = Math.min(a.length, b.length, 160);
  if (n < 20) return null;
  const x = a.slice(-n);
  const y = b.slice(-n);
  const mx = x.reduce((s, v) => s + v, 0) / n;
  const my = y.reduce((s, v) => s + v, 0) / n;
  let c = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    c += dx * dy;
    vx += dx * dx;
    vy += dy * dy;
  }
  if (vx <= 0 || vy <= 0) return null;
  return c / Math.sqrt(vx * vy);
}

export function correlationLookup(
  returns: Record<string, number[]>,
): (a: string, b: string) => number | null {
  const cache = new Map<string, number | null>();
  return (a, b) => {
    if (a === b) return 1;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (cache.has(key)) return cache.get(key) ?? null;
    const ra = returns[a];
    const rb = returns[b];
    const v = ra && rb ? pearson(ra, rb) : null;
    cache.set(key, v);
    return v;
  };
}
