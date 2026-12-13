import { timeSample, type Timing } from '../engine/feedHealth';
import { desktop } from '../engine/market';

export const targets = [
  ['币安永续', 'https://fapi.binance.com/fapi/v1/time'],
  ['币安现货', 'https://api.binance.com/api/v3/time'],
  ['OKX', 'https://www.okx.com/api/v5/public/time'],
  ['Bybit', 'https://api.bybit.com/v5/market/time'],
  ['Coinbase', 'https://api.exchange.coinbase.com/time'],
] as const;
export type Probe = { name: string; state: string; sample?: Timing };
export type Health = {
  probes: Probe[];
  reference: string;
  catalog: string;
  gate: string;
  links: { id: string; status: string; count: number; retry: number; age?: number }[];
};
export function timestamp(i: number, d: any) {
  if (i === 2) return d?.code === '0' ? Number(d.data?.[0]?.ts) : NaN;
  if (i === 3) return d?.retCode === 0 ? Number(d.time) : NaN;
  if (i === 4) return Math.round(Number(d?.epoch) * 1000);
  return Number(d?.serverTime);
}
export async function probe(i: number): Promise<Probe> {
  const [name, url] = targets[i];
  const start = Date.now(),
    mark = performance.now();
  try {
    const res = await desktop()?.fetchMarket?.(url);
    if (!res?.ok) return { name, state: res?.status ? 'HTTP ' + res.status : '网络失败或超时' };
    const end = Date.now();
    const sample = timeSample(start, end, timestamp(i, JSON.parse(res.body)));
    if (!sample || Math.abs(end - start - (performance.now() - mark)) > 100)
      return { name, state: '时差或往返超限' };
    return { name, state: '可达', sample };
  } catch {
    return { name, state: '无法取得有效时间' };
  }
}
// Each provider gets one vote. Never combine mutually inconsistent clusters.
export function consensus(probes: Probe[], now: number) {
  const seen = new Set<string>();
  const candidates = probes
    .filter((p) => {
      const vendor = p.name.startsWith('币安') ? '币安' : p.name;
      if (!p.sample || seen.has(vendor) || now < p.sample.at || now - p.sample.at > 75000) return false;
      seen.add(vendor);
      return true;
    })
    .sort((a, b) => a.sample!.offset - b.sample!.offset);
  const groups = candidates
    .map((p,i) =>
      candidates.slice(i).filter((x) => x.sample!.offset - p.sample!.offset <= 250),
    )
    .sort((a, b) => b.length - a.length);
  const chosen = groups[0];
  if (
    !chosen ||
    chosen.length < 2 ||
    chosen.length * 2 <= candidates.length ||
    groups[1]?.length === chosen.length
  )
    return;
  const samples = chosen.map((x) => x.sample!);
  const offset = Math.round(
    (samples[Math.floor((samples.length - 1) / 2)].offset + samples[Math.floor(samples.length / 2)].offset) / 2,
  );
  return {
    reference: chosen.map((p) => p.name).sort().join(' + '),
    sample: { at: Math.min(...samples.map((x) => x.at)), offset, rtt: Math.max(...samples.map((x) => x.rtt)) },
  };
}
export function entryGate(reference: string, rankedAt: number, now: number, paused: boolean, book: boolean) {
  if (paused) return '全局已暂停新仓';
  if (!reference) return '缺少一致的时间源';
  if (!reference.includes('币安永续')) return '币安永续时间未确认，仅观察';
  if (!rankedAt || now < rankedAt || now - rankedAt >= 120000) return '缺少有效合约和排名';
  if (!book) return '等待有效永续盘口';
  return '';
}
