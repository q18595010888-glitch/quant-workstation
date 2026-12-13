export type Timing = { offset: number; rtt: number; at: number };

// Compare the exchange timestamp to the midpoint of a short, uncached request.
export function timeSample(start: number, end: number, server: number): Timing | null {
  const rtt = end - start;
  const offset = Math.round(server - start - rtt / 2);
  if (!Number.isSafeInteger(server) || !Number.isFinite(offset) ||
      Math.abs(offset) > 120_000 || rtt < 0 || rtt > 2000) return null;
  return { offset, rtt, at: end };
}

export class ExchangeClock {
  sample?: Timing;
  record(value: Timing) {
    if (!this.sample || value.at - this.sample.at > 45_000 || value.rtt < this.sample.rtt) this.sample = value;
  }
  now(local = Date.now()) {
    const t = this.sample;
    if (t && (local < t.at || local - t.at > 180_000)) this.sample = undefined;
    return local + (this.sample?.offset ?? 0);
  }
}

export function feedProblem(now: number, received: number, fresh: number) {
  if (now - received >= 10_000) return '推送中断';
  if (now - fresh >= 6000) return '行情积压';
  return '';
}

export function bestLevels(data: Record<string, unknown>) {
  const bid = Array.isArray(data.b) ? data.b[0] : null;
  const ask = Array.isArray(data.a) ? data.a[0] : null;
  if (!Array.isArray(bid) || !Array.isArray(ask)) return null;
  const [b, B, a, A] = [bid[0], bid[1], ask[0], ask[1]].map(Number);
  if (!(b < a) || ![b, B, a, A].every(x => Number.isFinite(x) && x > 0)) return null;
  return { b, B, a, A };
}
