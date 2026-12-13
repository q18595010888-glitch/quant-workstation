import { atr } from './indicators';
import { STRATEGIES, type Strategy } from './strategies';
import type { Candle, Timeframe } from './types';

const FORMAT = 'quant-workstation.strategy';
const TIMEFRAMES: Timeframe[] = ['1m', '15m', '1h', '4h', '1d'];
const PRICES = ['open', 'high', 'low', 'close'] as const;
const OPS = ['gt', 'gte', 'lt', 'lte', 'crossesAbove', 'crossesBelow'] as const;
const TOP_KEYS = ['format', 'version', 'id', 'name', 'detail', 'note', 'symbols', 'timeframe', 'long', 'short', 'stop', 'target', 'exit'];

type PriceName = (typeof PRICES)[number];
type Op = (typeof OPS)[number];

export type Operand =
  | { price: PriceName }
  | { sma: number }
  | { ema: number }
  | { highest: number }
  | { lowest: number };

export interface RuleSpec {
  left: Operand;
  op: Op;
  right: Operand;
}

export type StopSpec =
  | { kind: 'bps'; bps: number }
  | { kind: 'atr'; length: number; mult: number }
  | { kind: 'range'; length: number };

export type TargetSpec = { kind: 'reward'; multiple: number } | { kind: 'bps'; bps: number };

export interface StrategySpec {
  format: typeof FORMAT;
  version: 1;
  id: string;
  name: string;
  detail: string;
  note: string;
  symbols: string[];
  timeframe: Timeframe;
  long: RuleSpec[];
  short: RuleSpec[];
  stop: StopSpec;
  target: TargetSpec;
  exit: 'opposite' | 'stop';
}

export type ParseResult = { ok: true; spec: StrategySpec } | { ok: false; error: string };

const BUILTIN_IDS = new Set(STRATEGIES.map((s) => s.id));

export function importStrategyText(text: string): ParseResult {
  if (text.length > 64_000) return { ok: false, error: '这份文件太大，不能导入。' };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: '读不到这份 JSON。请确认它是策略文件，不是一段代码。' };
  }
  return parseStrategySpec(value);
}

export function parseStrategySpec(value: unknown): ParseResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: '策略文件的最外层要是一个 JSON 对象。' };
  const row = value as Record<string, unknown>;
  const extra = rejectKeys(row, TOP_KEYS);
  if (extra) return { ok: false, error: extra };
  if (row.format !== FORMAT) return { ok: false, error: '不是这份软件认识的策略文件。format 要写成 quant-workstation.strategy。' };
  if (row.version !== 1) return { ok: false, error: 'version 只能是 1。' };
  if (typeof row.id !== 'string' || !/^imp_[a-z][a-z0-9_]{0,31}$/.test(row.id)) {
    return { ok: false, error: 'id 要用 imp_ 开头，后面是小写英文、数字或下划线。' };
  }
  if (BUILTIN_IDS.has(row.id)) return { ok: false, error: '这个 id 和内置策略冲突。' };
  const name = cleanText(row.name, 32);
  if (!name) return { ok: false, error: '名称不能为空，也不要超过 32 个字。' };
  const detail = row.detail == null || row.detail === '' ? '' : cleanText(row.detail, 80);
  if (detail == null) return { ok: false, error: 'detail 最长 80 个字。' };
  const note = row.note == null || row.note === '' ? '' : cleanText(row.note, 240);
  if (note == null) return { ok: false, error: 'note 最长 240 个字。' };
  const symbols = readSymbols(row.symbols);
  if (typeof symbols === 'string') return { ok: false, error: symbols };
  if (!TIMEFRAMES.includes(row.timeframe as Timeframe)) return { ok: false, error: '周期只能是 1m、15m、1h、4h、1d。' };
  const long = readRules(row.long, '做多');
  if (typeof long === 'string') return { ok: false, error: long };
  const short = readRules(row.short, '做空');
  if (typeof short === 'string') return { ok: false, error: short };
  if (!long.length && !short.length) return { ok: false, error: '至少写一条做多或做空条件，每边最多 4 条。' };
  const stop = readStop(row.stop);
  if (typeof stop === 'string') return { ok: false, error: stop };
  const target = readTarget(row.target);
  if (typeof target === 'string') return { ok: false, error: target };
  const exit = row.exit == null ? 'opposite' : row.exit;
  if (exit !== 'opposite' && exit !== 'stop') return { ok: false, error: '出场只能是 opposite 或 stop。' };
  return {
    ok: true,
    spec: {
      format: FORMAT,
      version: 1,
      id: row.id,
      name,
      detail: detail || `${symbols.join(' · ')} · ${row.timeframe}`,
      note: note || '',
      symbols,
      timeframe: row.timeframe as Timeframe,
      long,
      short,
      stop,
      target,
      exit,
    },
  };
}

export function readImportList(raw: unknown): StrategySpec[] {
  if (!Array.isArray(raw)) return [];
  const out: StrategySpec[] = [];
  for (const item of raw.slice(0, 24)) {
    const parsed = parseStrategySpec(item);
    if (!parsed.ok) continue;
    if (out.some((s) => s.id === parsed.spec.id)) continue;
    out.push(parsed.spec);
  }
  return out;
}

export function sanitizeDeletedIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const id of raw) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_]{1,48}$/.test(id) || out.includes(id)) continue;
    out.push(id);
  }
  return out.slice(0, 80);
}

export function compileStrategy(spec: StrategySpec): Strategy {
  return {
    id: spec.id,
    name: spec.name,
    detail: spec.detail,
    source: '导入的声明式文件。软件只按文件里的条件计算，不执行其中的代码。',
    approximation: spec.note || describeSpec(spec),
    role: 'strategy',
    symbols: [...spec.symbols],
    timeframe: spec.timeframe,
    defaultMode: 'observe',
    params: {},
    neighbors: [],
    tunes: [],
    imported: true,
    decide(ctx) {
      const candles = ctx.candles;
      const i = candles.length - 1;
      if (i < 1) return {};
      const longOn = rulesPass(spec.long, candles, i);
      const shortOn = rulesPass(spec.short, candles, i);
      if (ctx.position) {
        if (spec.exit === 'opposite') {
          if (ctx.position.side === 'long' && shortOn) return { exit: { reason: '反向条件成立' } };
          if (ctx.position.side === 'short' && longOn) return { exit: { reason: '反向条件成立' } };
        }
        return {};
      }
      const side = longOn ? 'long' : shortOn ? 'short' : null;
      if (!side) return {};
      const close = candles[i].c;
      const stop = stopPrice(side, candles, i, spec.stop);
      if (stop == null) return {};
      const target = targetPrice(side, close, stop, spec.target);
      if (target == null) return {};
      return {
        entry: {
          side,
          stop,
          target,
          reasons: [`${spec.name}：${side === 'long' ? '做多' : '做空'}条件成立`],
        },
      };
    },
  };
}

export function describeSpec(spec: StrategySpec): string {
  const stop = spec.stop.kind === 'bps' ? `止损 ${spec.stop.bps} bp` : spec.stop.kind === 'atr' ? `止损 ${spec.stop.mult} 倍 ATR(${spec.stop.length})` : `止损用前 ${spec.stop.length} 根的高低点`;
  const target = spec.target.kind === 'reward' ? `止盈 ${spec.target.multiple} 倍风险` : `止盈 ${spec.target.bps} bp`;
  const exit = spec.exit === 'opposite' ? '反向条件出现就平仓' : '只按止损和止盈出场';
  return `${spec.timeframe}。${stop}，${target}。${exit}。导入后默认只观察。`;
}

function rejectKeys(row: object, allowed: string[]): string | null {
  for (const key of Object.keys(row)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return '文件里有不能使用的字段。';
    if (!allowed.includes(key)) return `文件里有不认识的字段：${key}。`;
  }
  return null;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > max || /[\u0000-\u001f]/.test(text)) return null;
  return text;
}

function readSymbols(raw: unknown): string[] | string {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 6) return '合约要写成 BTCUSDT 这种名字，1 到 6 个。';
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !/^[A-Z0-9]{2,18}USDT$/.test(item) || out.includes(item)) return '合约要写成 BTCUSDT 这种名字，1 到 6 个。';
    out.push(item);
  }
  return out;
}

function readRules(raw: unknown, side: string): RuleSpec[] | string {
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.length > 4) return `${side}条件最多 4 条。`;
  const out: RuleSpec[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return `${side}条件要写成 left、op、right。`;
    const row = item as Record<string, unknown>;
    const extra = rejectKeys(row, ['left', 'op', 'right']);
    if (extra) return extra;
    if (!OPS.includes(row.op as Op)) return '比较符只能是 gt、gte、lt、lte、crossesAbove、crossesBelow。';
    const left = readOperand(row.left);
    const right = readOperand(row.right);
    if (!left || !right) return '价格只能是 open、high、low、close，指标只能是 sma、ema、highest、lowest，长度 2 到 200。';
    out.push({ left, op: row.op as Op, right });
  }
  return out;
}

function readOperand(raw: unknown): Operand | null {
  if (typeof raw === 'string') return PRICES.includes(raw as PriceName) ? { price: raw as PriceName } : null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const keys = Object.keys(row);
  if (keys.length !== 1) return null;
  const key = keys[0];
  if (key === 'price') return PRICES.includes(row.price as PriceName) ? { price: row.price as PriceName } : null;
  const length = intIn(row[key], 2, 200);
  if (length == null) return null;
  if (key === 'sma' || key === 'ema' || key === 'highest' || key === 'lowest') return { [key]: length } as Operand;
  return null;
}

function readStop(raw: unknown): StopSpec | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return '止损要写 kind：bps、atr 或 range。';
  const row = raw as Record<string, unknown>;
  if (row.kind === 'bps') {
    const extra = rejectKeys(row, ['kind', 'bps']);
    if (extra) return extra;
    const bps = intIn(row.bps, 5, 2000);
    return bps == null ? '止损 bp 要在 5 到 2000。' : { kind: 'bps', bps };
  }
  if (row.kind === 'atr') {
    const extra = rejectKeys(row, ['kind', 'length', 'mult']);
    if (extra) return extra;
    const length = intIn(row.length, 2, 200);
    const mult = numIn(row.mult, 0.2, 10);
    return length == null || mult == null ? 'ATR 止损的长度要在 2 到 200，倍数要在 0.2 到 10。' : { kind: 'atr', length, mult };
  }
  if (row.kind === 'range') {
    const extra = rejectKeys(row, ['kind', 'length']);
    if (extra) return extra;
    const length = intIn(row.length, 2, 200);
    return length == null ? '区间止损的长度要在 2 到 200。' : { kind: 'range', length };
  }
  return '止损要写 kind：bps、atr 或 range。';
}

function readTarget(raw: unknown): TargetSpec | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return '止盈要写 kind：reward 或 bps。';
  const row = raw as Record<string, unknown>;
  if (row.kind === 'reward') {
    const extra = rejectKeys(row, ['kind', 'multiple']);
    if (extra) return extra;
    const multiple = numIn(row.multiple, 0.2, 10);
    return multiple == null ? '止盈倍数要在 0.2 到 10。' : { kind: 'reward', multiple };
  }
  if (row.kind === 'bps') {
    const extra = rejectKeys(row, ['kind', 'bps']);
    if (extra) return extra;
    const bps = intIn(row.bps, 5, 2000);
    return bps == null ? '止盈 bp 要在 5 到 2000。' : { kind: 'bps', bps };
  }
  return '止盈要写 kind：reward 或 bps。';
}

function intIn(value: unknown, lo: number, hi: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (Math.abs(value - rounded) > 1e-6 || rounded < lo || rounded > hi) return null;
  return rounded;
}

function numIn(value: unknown, lo: number, hi: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < lo || value > hi) return null;
  return value;
}

function rulesPass(rules: RuleSpec[], candles: Candle[], i: number): boolean {
  if (!rules.length) return false;
  return rules.every((rule) => compare(rule, candles, i));
}

function compare(rule: RuleSpec, candles: Candle[], i: number): boolean {
  const left = operandAt(rule.left, candles, i);
  const right = operandAt(rule.right, candles, i);
  if (left == null || right == null) return false;
  if (rule.op === 'gt') return left > right;
  if (rule.op === 'gte') return left >= right;
  if (rule.op === 'lt') return left < right;
  if (rule.op === 'lte') return left <= right;
  const prevL = operandAt(rule.left, candles, i - 1);
  const prevR = operandAt(rule.right, candles, i - 1);
  if (prevL == null || prevR == null) return false;
  if (rule.op === 'crossesAbove') return prevL <= prevR && left > right;
  return prevL >= prevR && left < right;
}

function operandAt(operand: Operand, candles: Candle[], i: number): number | null {
  if (i < 0 || i >= candles.length) return null;
  if ('price' in operand) {
    const candle = candles[i];
    if (operand.price === 'open') return candle.o;
    if (operand.price === 'high') return candle.h;
    if (operand.price === 'low') return candle.l;
    return candle.c;
  }
  if ('highest' in operand) return extreme(candles, i, operand.highest, 'h', true);
  if ('lowest' in operand) return extreme(candles, i, operand.lowest, 'l', false);
  const length = 'sma' in operand ? operand.sma : operand.ema;
  if (i < length - 1) return null;
  if ('sma' in operand) {
    let sum = 0;
    for (let j = i - length + 1; j <= i; j++) sum += candles[j].c;
    return sum / length;
  }
  const k = 2 / (length + 1);
  let value = candles[0].c;
  for (let j = 1; j <= i; j++) value = candles[j].c * k + value * (1 - k);
  return value;
}

function extreme(candles: Candle[], i: number, length: number, field: 'h' | 'l', max: boolean): number | null {
  if (i < length) return null;
  let value = max ? -Infinity : Infinity;
  for (let j = i - length; j < i; j++) {
    const next = candles[j][field];
    if (max ? next > value : next < value) value = next;
  }
  return Number.isFinite(value) ? value : null;
}

function stopPrice(side: 'long' | 'short', candles: Candle[], i: number, stop: StopSpec): number | null {
  const close = candles[i].c;
  if (!(close > 0)) return null;
  if (stop.kind === 'bps') {
    const px = side === 'long' ? close * (1 - stop.bps / 10_000) : close * (1 + stop.bps / 10_000);
    return px > 0 ? px : null;
  }
  if (stop.kind === 'atr') {
    const width = atr(candles, stop.length, i);
    if (width == null || !(width > 0)) return null;
    const px = side === 'long' ? close - stop.mult * width : close + stop.mult * width;
    return px > 0 ? px : null;
  }
  if (side === 'long') {
    const px = extreme(candles, i, stop.length, 'l', false);
    return px != null && px < close ? px : null;
  }
  const px = extreme(candles, i, stop.length, 'h', true);
  return px != null && px > close ? px : null;
}

function targetPrice(side: 'long' | 'short', close: number, stop: number, target: TargetSpec): number | null {
  if (target.kind === 'bps') {
    const px = side === 'long' ? close * (1 + target.bps / 10_000) : close * (1 - target.bps / 10_000);
    return px > 0 ? px : null;
  }
  const risk = Math.abs(close - stop);
  if (!(risk > 0)) return null;
  const px = side === 'long' ? close + target.multiple * risk : close - target.multiple * risk;
  return px > 0 ? px : null;
}
