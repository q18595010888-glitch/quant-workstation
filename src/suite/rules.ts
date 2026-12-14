import type { Quote, Print } from '../research/core';
import { depthOf } from '../research/analysis';
export const rules = [
  ['五档盘口失衡', '买方深度占优越过 +0.35 做多，卖方越过 −0.35 做空'],
  ['主动资金流反转', '五秒主动净额由负转正且价格仍低于五秒前做多，反向做空'],
  ['流动性扫单回归', '价格跌破前段低点、买盘缩量后收回做多，上扫卖盘后回落做空'],
  ['VWAP 偏离回归', '低于滚动成交均价一个波动尺度且回升做多，高于均价且回落做空'],
  ['CVD 背离', '价格创新低但累计主动净量高于上个低点做多，新高背离做空'],
  ['买卖价差回归', '价差从两倍中位数以上恢复，向前段中间价均值回归'],
  ['波动收缩与释放', '短期波动收缩后出现大幅变化且深度反向，逆冲击方向研究'],
  ['大额成交吸收', '大额主动卖出未压低中间价做多，主动买入未推高做空'],
  ['被动做市', '价差覆盖双边挂单费且深度相对平衡，双边挂单，超时撤单'],
  ['底层资产价差', '缺授权底层行情和换算规则，锁定'],
];
export const horizons = [1, 3, 5, 10, 30, 60, 180, 300, 900, 1800];
export const code = (i: number) => 'S' + String(i + 1).padStart(2, '0');
export const day = (t: number) => new Date(t + 28800000).toISOString().slice(0, 10);
const zone = (z: string) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: z,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  });
const zones = { us: zone('America/New_York'), kr: zone('Asia/Seoul') };
export function session(symbol: string, t: number) {
  if (['BTCUSDT', 'ETHUSDT'].includes(symbol)) return '全天';
  const kr = ['SKHYNIXUSDT', 'SAMSUNGUSDT'].includes(symbol);
  const [d, hm] = zones[kr ? 'kr' : 'us'].format(t).split(' ');
  if ([0, 6].includes(new Date(d).getUTCDay())) return '周末';
  if (!d.startsWith('2026-12')) return '日历未核实';
  if (d === '2026-12-25' || (kr && d === '2026-12-31')) return '节假日';
  const open = kr ? '09:00' : '09:30',
    close = kr ? '15:30' : d === '2026-12-24' ? '13:00' : '16:00';
  return hm >= open && hm < close ? '正盘' : '非正盘';
}
type Frame = {
  t: number;
  m: number;
  spread: number;
  bid: number;
  ask: number;
  imb: number;
  flow: number;
  cvd: number;
  qty: number;
  value: number;
  peak: number;
};
export type Idea = {
  i: number;
  s: number;
  symbol: string;
  t: number;
  m: number;
  state: string;
  period: string;
  scale: number;
  v: string;
};
const sum = (x: number[]) => x.reduce((a, b) => a + b, 0);
const avg = (x: number[]) => sum(x) / Math.max(1, x.length);
export class Detector {
  frames: Frame[] = [];
  lastId = -1;
  lastPrint = 0;
  gaps = 0;
  next = 0;
  cvd = 0;
  qty = 0;
  value = 0;
  peak = 0;
  flow = 0;
  state = '采样中';
  period = '—';
  lastSignal = new Map<number, number>();
  print(p: Print) {
    if (p.id <= this.lastId || p.event > p.received || p.received - p.event >= 3000) return;
    if (this.lastId >= 0 && p.id !== this.lastId + 1) {
      this.gaps++;
      this.frames = [];
      this.qty = this.value = this.cvd = this.flow = this.peak = 0;
    }
    this.lastId = p.id;
    this.lastPrint = p.event;
    const v = p.price * p.amount,
      side = p.buy ? 1 : -1;
    this.qty += p.amount;
    this.value += v;
    this.flow += v * side;
    this.cvd += p.amount * side;
    if (v > Math.abs(this.peak)) this.peak = v * side;
  }
  tick(q: Quote, maker: number, strength = 1): Idea[] {
    const t = q.received,
      d = depthOf(q);
    if (t < this.next || !d) return [];
    const f = this.frames,
      prev = f.at(-1);
    if (prev && t - prev.t > 3000) {
      f.length = 0;
      this.state = '异常行情';
    }
    const m = (q.ask + q.bid) / 2;
    const x = {
      t,
      m,
      spread: q.ask - q.bid,
      bid: d.bid,
      ask: d.ask,
      imb: d.imbalance,
      flow: this.flow,
      cvd: this.cvd,
      qty: this.qty,
      value: this.value,
      peak: this.peak,
    };
    this.qty = this.value = this.peak = this.flow = 0;
    this.next = t + 1000;
    while (f.length && t - f[0].t > 60000) f.shift();
    f.push(x);
    if (f.length < 21 || !prev) return [];
    const a = f.slice(0, -1),
      prices = a.map((b) => b.m),
      mean = avg(prices);
    const diff = a.slice(1).map((b, i) => Math.abs(b.m - prices[i]));
    const vol = avg(diff),
      scale = Math.max(Math.sqrt(avg(prices.map((p) => (p - mean) ** 2))), x.spread);
    const normal = a.map((b) => b.spread).sort((u, v) => u - v)[a.length >> 1];
    const liquid = t >= this.lastPrint && t - this.lastPrint < 3000;
    const change = m - prev.m;
    this.state =
      !liquid || x.spread > 3 * normal
        ? '低流动性'
        : Math.abs(change) > Math.max(5 * vol, 4 * normal)
          ? '极端波动'
          : Math.abs(x.imb) > 0.5
            ? '盘口失衡'
            : Math.abs(m - prices[0]) > sum(diff) * 0.55
              ? '趋势'
              : '震荡';
    this.period = session(q.symbol, t);
    const out: Idea[] = [];
    const emit = (i: number, s: number) => {
      if (!s || t - (this.lastSignal.get(i) ?? -Infinity) < 60000) return;
      out.push({ i, s, symbol: q.symbol, t, m, state: this.state, period: this.period, scale, v: '1.0.0' });
      if (i !== 8 || s < 0) this.lastSignal.set(i, t);
    };
    const dir = Math.sign(x.imb);
    if (Math.abs(x.imb) >= 0.35 * strength && prev.imb * dir < 0.35 * strength) emit(0, dir);
    const flow = sum(f.slice(-5).map((b) => b.flow)),
      old = sum(f.slice(-10, -5).map((b) => b.flow));
    if (liquid && flow * old < 0 && flow * (m - f[f.length - 6].m) < 0) emit(1, Math.sign(flow));
    const base = prices.slice(0, -1),
      lo = Math.min(...base),
      hi = Math.max(...base);
    if (prev.m < lo && m >= lo && prev.bid < x.bid) emit(2, 1);
    if (prev.m > hi && m <= hi && prev.ask < x.ask) emit(2, -1);
    const qty = sum(f.map((b) => b.qty)),
      vw = sum(f.map((b) => b.value)) / qty;
    if (liquid && qty > 0 && Math.abs(m - vw) > scale * strength && (m - vw) * change < 0)
      emit(3, Math.sign(change));
    const low = a[prices.indexOf(Math.min(...prices))],
      high = a[prices.indexOf(Math.max(...prices))];
    if (liquid && m < low.m && x.cvd > low.cvd) emit(4, 1);
    if (liquid && m > high.m && x.cvd < high.cvd) emit(4, -1);
    if (prev.spread > 2 * normal * strength && x.spread <= normal) emit(5, Math.sign(mean - m));
    if (
      avg(diff.slice(-5)) < 0.6 * vol &&
      Math.abs(change) > Math.max(normal, vol * 2 * strength) &&
      x.imb * change < 0
    )
      emit(6, -Math.sign(change));
    const peaks = a.map((b) => Math.abs(b.peak)).filter(Boolean);
    if (liquid && peaks.length >= 5 && Math.abs(x.peak) > 3 * avg(peaks) * strength && x.peak * change <= 0)
      emit(7, -Math.sign(x.peak));
    if (liquid && Math.abs(x.imb) < 0.2 && (x.spread / m) * 10000 > 2 * maker) {
      emit(8, 1);
      emit(8, -1);
    }
    return out;
  }
}
