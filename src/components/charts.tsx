import { useEffect, useRef } from 'react';
import { sma } from '../engine/indicators';
import { fmt } from '../engine/format';
import type { Candle } from '../engine/types';

export interface HLine { p: number; c: string }
export interface Mark { index: number; kind: 'buy' | 'sell' | 'short' | 'cover'; t: string }

function css(name: string, fallback: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function paint(cv: HTMLCanvasElement, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
  const w = cv.clientWidth;
  const h = cv.clientHeight;
  if (w < 4 || h < 4) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.floor(w * dpr);
  cv.height = Math.floor(h * dpr);
  const g = cv.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw(g, w, h);
}

export function useSizedCanvas(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const run = () => paint(cv, draw);
    run();
    const ro = new ResizeObserver(run);
    ro.observe(cv);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

export function drawCandles(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  candles: Candle[],
  full: Candle[],
  start: number,
  opt: { vol?: boolean; hlines?: HLine[]; marks?: Mark[]; lastLine?: number | null; mas?: boolean },
) {
  const bg = css('--panel', '#12161c');
  const grid = css('--grid', 'rgba(255,255,255,.045)');
  const muted = css('--t3', '#6b7280');
  const up = css('--up', '#f0525d');
  const down = css('--down', '#2bb58a');
  const ma20 = css('--acc', '#d9b26f');
  const ma60 = css('--acc2', '#8fb3ff');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  if (candles.length < 2) {
    g.fillStyle = muted;
    g.font = '12px "Noto Sans SC", sans-serif';
    g.fillText('没有足够的 K 线', 16, 28);
    return;
  }
  const padR = 74;
  const padB = 26;
  const volH = opt.vol === false ? 0 : Math.round(h * 0.16);
  const top = 10;
  const cw = w - padR;
  const ch = h - padB - volH - top;
  let hi = Math.max(...candles.map((x) => x.h));
  let lo = Math.min(...candles.map((x) => x.l));
  (opt.hlines || []).forEach((l) => {
    hi = Math.max(hi, l.p);
    lo = Math.min(lo, l.p);
  });
  const pad = (hi - lo) * 0.08 || 1;
  hi += pad;
  lo -= pad;
  const y = (p: number) => top + ((hi - p) / (hi - lo)) * ch;
  const step = cw / candles.length;
  const bw = Math.max(3, step * 0.62);
  g.font = '11px "Noto Sans Mono", monospace';
  g.textAlign = 'left';
  for (let i = 0; i <= 5; i++) {
    const p = lo + ((hi - lo) * i) / 5;
    const yy = Math.round(y(p)) + 0.5;
    g.strokeStyle = grid;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, yy);
    g.lineTo(cw, yy);
    g.stroke();
    g.fillStyle = muted;
    g.fillText(fmt(p, 2), cw + 8, yy + 4);
  }
  for (let i = 0; i < candles.length; i += 12) {
    const xx = Math.round(i * step) + 0.5;
    g.strokeStyle = grid;
    g.beginPath();
    g.moveTo(xx, top);
    g.lineTo(xx, top + ch + volH);
    g.stroke();
    const d = new Date(candles[i].t + 8 * 3600_000);
    const label = `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:00`;
    g.fillStyle = muted;
    g.textAlign = 'center';
    g.fillText(label, i * step + step / 2, h - 8);
  }
  if (volH) {
    const vmax = Math.max(...candles.map((x) => x.v)) || 1;
    candles.forEach((c, i) => {
      const hh = (c.v / vmax) * (volH - 8);
      g.fillStyle = c.c >= c.o ? colorAlpha(up, 0.35) : colorAlpha(down, 0.35);
      g.fillRect(i * step + (step - bw) / 2, top + ch + volH - hh, bw, hh);
    });
  }
  candles.forEach((c, i) => {
    const x = i * step + step / 2;
    const col = c.c >= c.o ? up : down;
    g.strokeStyle = col;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(Math.round(x) + 0.5, y(c.h));
    g.lineTo(Math.round(x) + 0.5, y(c.l));
    g.stroke();
    const yo = y(Math.max(c.o, c.c));
    const yc = y(Math.min(c.o, c.c));
    g.fillStyle = col;
    g.fillRect(x - bw / 2, yo, bw, Math.max(1, yc - yo));
  });
  if (opt.mas !== false) {
    const closes = full.map((x) => x.c);
    ([[20, ma20], [60, ma60]] as const).forEach(([n, col]) => {
      g.strokeStyle = col;
      g.lineWidth = 1.3;
      g.beginPath();
      let started = false;
      for (let i = 0; i < candles.length; i++) {
        const m = sma(closes, n, start + i);
        if (m == null) continue;
        const x = i * step + step / 2;
        if (!started) {
          g.moveTo(x, y(m));
          started = true;
        } else g.lineTo(x, y(m));
      }
      g.stroke();
    });
  }
  const tags: { y: number; c: string; t: string; last?: boolean; ly?: number }[] = [];
  (opt.hlines || []).forEach((l) => {
    const yy = Math.round(y(l.p)) + 0.5;
    g.save();
    g.setLineDash([5, 4]);
    g.strokeStyle = paintColor(l.c);
    g.beginPath();
    g.moveTo(0, yy);
    g.lineTo(cw, yy);
    g.stroke();
    g.restore();
    tags.push({ y: yy, c: paintColor(l.c), t: fmt(l.p, 2) });
  });
  (opt.marks || []).forEach((m) => {
    if (m.index < 0 || m.index >= candles.length) return;
    const x = m.index * step + step / 2;
    const c = candles[m.index];
    g.font = '600 11px "Noto Sans SC", sans-serif';
    g.textAlign = 'center';
    const upKind = m.kind === 'buy' || m.kind === 'cover';
    const yy = upKind ? y(c.l) + 10 : y(c.h) - 10;
    g.fillStyle = upKind ? up : down;
    g.beginPath();
    if (upKind) {
      g.moveTo(x, yy);
      g.lineTo(x - 5, yy + 8);
      g.lineTo(x + 5, yy + 8);
    } else {
      g.moveTo(x, yy);
      g.lineTo(x - 5, yy - 8);
      g.lineTo(x + 5, yy - 8);
    }
    g.closePath();
    g.fill();
    g.fillText(m.t, x, upKind ? yy + 22 : yy - 12);
  });
  if (opt.lastLine != null && opt.lastLine > lo && opt.lastLine < hi) {
    const yy = Math.round(y(opt.lastLine)) + 0.5;
    const rising = opt.lastLine >= candles[candles.length - 1].o;
    g.save();
    g.setLineDash([2, 3]);
    g.strokeStyle = 'rgba(127,127,127,.45)';
    g.beginPath();
    g.moveTo(0, yy);
    g.lineTo(cw, yy);
    g.stroke();
    g.restore();
    tags.push({ y: yy, c: rising ? up : down, t: fmt(opt.lastLine, 2), last: true });
  }
  tags.sort((a, b) => a.y - b.y);
  tags.forEach((t) => {
    t.ly = t.y;
  });
  for (let i = 1; i < tags.length; i++) {
    if ((tags[i].ly ?? 0) - (tags[i - 1].ly ?? 0) < 19) tags[i].ly = (tags[i - 1].ly ?? 0) + 19;
  }
  tags.forEach((t) => {
    const ly = t.ly ?? t.y;
    if (Math.abs(ly - t.y) > 1) {
      g.strokeStyle = t.c;
      g.beginPath();
      g.moveTo(cw, t.y);
      g.lineTo(cw + 3, ly);
      g.stroke();
    }
    g.fillStyle = t.c;
    g.fillRect(cw + 2, ly - 9, padR - 6, 18);
    g.fillStyle = t.last ? '#fff' : '#0b0d11';
    g.textAlign = 'left';
    g.font = '600 11px "Noto Sans Mono", monospace';
    g.fillText(t.t, cw + 8, ly + 4);
  });
}

function paintColor(c: string): string {
  const m = /^var\((--[^)]+)\)$/.exec(c.trim());
  return m ? css(m[1], '#d9b26f') : c;
}

function colorAlpha(hex: string, a: number): string {
  if (hex.startsWith('#')) {
    const n = hex.slice(1);
    const full = n.length === 3 ? n.split('').map((c) => c + c).join('') : n;
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${a})`;
  }
  return hex;
}

export function CandleChart(props: {
  candles: Candle[];
  hlines?: HLine[];
  marks?: Mark[];
  vol?: boolean;
  mas?: boolean;
  lastLine?: number | null;
  interactive?: boolean;
  resetKey?: string;
}) {
  const view = useRef({ end: props.candles.length, count: Math.min(60, props.candles.length || 60), follow: true });
  const drag = useRef<{ x: number; end: number } | null>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    view.current = { end: props.candles.length, count: Math.min(60, Math.max(20, props.candles.length)), follow: true };
  }, [props.resetKey]);

  useEffect(() => {
    if (view.current.follow) view.current.end = props.candles.length;
    const cv = ref.current;
    if (!cv) return;
    const draw = () => {
      const all = propsRef.current.candles;
      if (view.current.follow) view.current.end = all.length;
      const count = Math.max(10, Math.min(view.current.count, all.length || 10));
      const end = Math.max(count, Math.min(view.current.end, all.length));
      const start = Math.max(0, end - count);
      view.current.end = end;
      view.current.count = count;
      paint(cv, (g, w, h) =>
        drawCandles(g, w, h, all.slice(start, end), all, start, {
          vol: propsRef.current.vol,
          hlines: propsRef.current.hlines,
          marks: (propsRef.current.marks || []).map((m) => ({ ...m, index: m.index - start })).filter((m) => m.index >= 0 && m.index < count),
          lastLine: propsRef.current.lastLine,
          mas: propsRef.current.mas,
        }),
      );
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(cv);
    const wheel = (e: WheelEvent) => {
      if (!propsRef.current.interactive) return;
      e.preventDefault();
      const all = propsRef.current.candles.length;
      const next = Math.round(view.current.count * (e.deltaY > 0 ? 1.12 : 0.88));
      view.current.count = Math.max(20, Math.min(all || 20, next));
      draw();
    };
    const down = (e: PointerEvent) => {
      if (!propsRef.current.interactive) return;
      drag.current = { x: e.clientX, end: view.current.end };
      cv.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!drag.current) return;
      const all = propsRef.current.candles.length;
      const px = cv.clientWidth / view.current.count;
      const bars = Math.round((e.clientX - drag.current.x) / Math.max(4, px));
      const end = Math.max(view.current.count, Math.min(all, drag.current.end - bars));
      view.current.end = end;
      view.current.follow = end >= all;
      draw();
    };
    const up = () => {
      drag.current = null;
    };
    const dbl = () => {
      view.current.follow = true;
      view.current.end = propsRef.current.candles.length;
      view.current.count = Math.min(60, propsRef.current.candles.length || 60);
      draw();
    };
    cv.addEventListener('wheel', wheel, { passive: false });
    cv.addEventListener('pointerdown', down);
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerup', up);
    cv.addEventListener('dblclick', dbl);
    return () => {
      ro.disconnect();
      cv.removeEventListener('wheel', wheel);
      cv.removeEventListener('pointerdown', down);
      cv.removeEventListener('pointermove', move);
      cv.removeEventListener('pointerup', up);
      cv.removeEventListener('dblclick', dbl);
    };
  }, [props.candles, props.hlines, props.marks, props.vol, props.mas, props.lastLine, props.resetKey]);

  return <canvas ref={ref} style={{ width: '100%', height: '100%', cursor: props.interactive ? 'grab' : 'default' }} />;
}

export function LineChart({
  series,
  zero,
  format,
}: {
  series: { v: number[]; c: string; w?: number; dash?: number[]; fill?: string }[];
  zero?: boolean;
  format?: (v: number) => string;
}) {
  const ref = useSizedCanvas((g, w, h) => {
    const grid = css('--grid', 'rgba(255,255,255,.045)');
    const muted = css('--t3', '#6b7280');
    g.clearRect(0, 0, w, h);
    const s0 = series[0]?.v || [];
    if (s0.length < 2) return;
    const padR = 56;
    const padB = 8;
    const top = 8;
    const cw = w - padR;
    const ch = h - padB - top;
    let hi = -Infinity;
    let lo = Infinity;
    for (const s of series) {
      for (const n of s.v) {
        if (!Number.isFinite(n)) continue;
        if (n > hi) hi = n;
        if (n < lo) lo = n;
      }
    }
    if (!Number.isFinite(hi) || !Number.isFinite(lo)) return;
    const minSpan = Math.max(Math.abs(hi) * 0.012, 1);
    if (hi - lo < minSpan) {
      const mid = (hi + lo) / 2;
      hi = mid + minSpan / 2;
      lo = mid - minSpan / 2;
    }
    const pd = (hi - lo) * 0.08 || 1;
    hi += pd;
    lo -= pd;
    const x = (i: number) => (i / (s0.length - 1)) * cw;
    const y = (v: number) => top + ((hi - v) / (hi - lo)) * ch;
    g.font = '11px "Noto Sans Mono", monospace';
    for (let i = 0; i <= 4; i++) {
      const v = lo + ((hi - lo) * i) / 4;
      const yy = Math.round(y(v)) + 0.5;
      g.strokeStyle = grid;
      g.beginPath();
      g.moveTo(0, yy);
      g.lineTo(cw, yy);
      g.stroke();
      g.fillStyle = muted;
      g.textAlign = 'left';
      g.fillText(format ? format(v) : v.toFixed(1), cw + 8, yy + 4);
    }
    if (zero) {
      const yy = Math.round(y(0)) + 0.5;
      g.strokeStyle = 'rgba(127,127,127,.35)';
      g.beginPath();
      g.moveTo(0, yy);
      g.lineTo(cw, yy);
      g.stroke();
    }
    for (const s of series) {
      if (s.fill) {
        const grd = g.createLinearGradient(0, top, 0, top + ch);
        grd.addColorStop(0, s.fill);
        grd.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = grd;
        g.beginPath();
        g.moveTo(0, y(lo));
        s.v.forEach((v, i) => g.lineTo(x(i), y(v)));
        g.lineTo(cw, y(lo));
        g.closePath();
        g.fill();
      }
      g.strokeStyle = s.c;
      g.lineWidth = s.w || 1.6;
      g.setLineDash(s.dash || []);
      g.beginPath();
      s.v.forEach((v, i) => (i ? g.lineTo(x(i), y(v)) : g.moveTo(x(i), y(v))));
      g.stroke();
      g.setLineDash([]);
    }
  }, [series, zero]);
  return <canvas ref={ref} />;
}

export function Heatmap({ names, matrix }: { names: string[]; matrix: (number | null)[][] }) {
  const ref = useSizedCanvas((g, w, h) => {
    const n = names.length;
    if (!n) return;
    const left = 52;
    const top = 26;
    const cell = Math.min((w - left - 6) / n, (h - top - 4) / n);
    g.clearRect(0, 0, w, h);
    g.font = '11.5px "Noto Sans SC", sans-serif';
    g.fillStyle = css('--t2', '#8b919c');
    for (let i = 0; i < n; i++) {
      g.textAlign = 'center';
      g.fillText(names[i], left + i * cell + cell / 2, 16);
      g.textAlign = 'right';
      g.fillText(names[i], left - 6, top + i * cell + cell / 2 + 4);
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const c = matrix[i]?.[j];
        const a = c == null ? 0 : Math.max(0, c);
        g.fillStyle = c != null && c > 0.85 && i !== j ? `rgba(240,120,90,${0.35 + a * 0.5})` : `rgba(217,178,111,${0.08 + a * 0.75})`;
        g.fillRect(left + j * cell + 1.5, top + i * cell + 1.5, cell - 3, cell - 3);
        g.fillStyle = c != null && c > 0.55 ? '#1a1408' : css('--t2', '#c9cdd6');
        g.textAlign = 'center';
        g.font = '11px "Noto Sans Mono", monospace';
        g.fillText(c == null ? '—' : c.toFixed(2), left + j * cell + cell / 2, top + i * cell + cell / 2 + 4);
      }
    }
  }, [names, matrix]);
  return <canvas ref={ref} style={{ width: '100%', height: '300px' }} />;
}

export function Spark({ values, up }: { values: number[]; up: boolean }) {
  if (values.length < 2) return <svg width="84" height="26" />;
  const w = 84;
  const h = 26;
  const mn = Math.min(...values);
  const mx = Math.max(...values);
  const pts = values
    .map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - mn) / (mx - mn || 1)) * (h - 4)).toFixed(1)}`)
    .join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      <polyline points={pts} fill="none" stroke={up ? 'var(--up)' : 'var(--down)'} strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}
