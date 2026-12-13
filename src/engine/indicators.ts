import type { Candle } from './types';

export function sma(values: number[], n: number, i: number): number | null {
  if (n <= 0 || i < n - 1 || i >= values.length) return null;
  let s = 0;
  for (let j = i - n + 1; j <= i; j++) s += values[j];
  return s / n;
}

export function atr(candles: Candle[], n: number, i: number): number | null {
  if (n <= 0 || i < n || i >= candles.length) return null;
  let s = 0;
  for (let j = i - n + 1; j <= i; j++) {
    const prev = j > 0 ? candles[j - 1].c : candles[j].o;
    const tr = Math.max(
      candles[j].h - candles[j].l,
      Math.abs(candles[j].h - prev),
      Math.abs(candles[j].l - prev),
    );
    s += tr;
  }
  return s / n;
}

export function closesOf(candles: Candle[]): number[] {
  return candles.map((c) => c.c);
}

export function zscore(values: number[], n: number): number | null {
  if (values.length < n || n < 2) return null;
  const w = values.slice(-n);
  const m = w.reduce((a, b) => a + b, 0) / n;
  let v = 0;
  for (const x of w) v += (x - m) ** 2;
  const sd = Math.sqrt(v / n);
  if (sd === 0) return null;
  return (w[w.length - 1] - m) / sd;
}
