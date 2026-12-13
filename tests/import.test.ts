import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_POSITION_COLUMNS, sanitizePositionColumns } from '../src/engine/columns';
import { compileStrategy, importStrategyText, readImportList, sanitizeDeletedIds } from '../src/engine/declarative';
import { liquidationDistance, marginRatio, paperLiquidation } from '../src/engine/liquidation';
import { LIVE_TRADING } from '../src/engine/live';
import type { Candle } from '../src/engine/types';

const samplePath = new URL('../docs/import/示例-收盘站上均线.json', import.meta.url);
const sampleText = readFileSync(samplePath, 'utf8');

function flat(n: number, close: number, t0 = 0): Candle[] {
  return Array.from({ length: n }, (_, i) => ({ t: t0 + i * 3_600_000, o: close, h: close, l: close, c: close, v: 1 }));
}

describe('strategy import', () => {
  it('loads the sample file as an observation-only strategy and can evaluate a cross', () => {
    const parsed = importStrategyText(sampleText);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const strategy = compileStrategy(parsed.spec);
    expect(strategy.defaultMode).toBe('observe');
    expect(strategy.imported).toBe(true);
    expect(strategy.decide.toString()).not.toContain(parsed.spec.note);
    const candles = [...flat(21, 100), { t: 22 * 3_600_000, o: 100, h: 112, l: 100, c: 110, v: 1 }];
    const decision = strategy.decide({ symbol: 'BTCUSDT', candles, all: {}, params: {} });
    expect(decision.entry?.side).toBe('long');
    expect(decision.entry?.stop).toBeCloseTo(110 * (1 - 80 / 10_000), 6);
    expect(decision.entry?.target).toBeGreaterThan(110);
  });

  it('rejects code, unknown fields, and broken JSON in Chinese', () => {
    expect(importStrategyText('not json').ok).toBe(false);
    expect(importStrategyText('not json')).toMatchObject({ error: expect.stringContaining('读不到') });
    const code = importStrategyText(JSON.stringify({ format: 'quant-workstation.strategy', version: 1, eval: 'process.exit(1)' }));
    expect(code.ok).toBe(false);
    if (!code.ok) expect(code.error).toContain('不认识的字段');
    const wrong = importStrategyText(JSON.stringify({ format: 'signal-studio', version: 1 }));
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.error).toContain('quant-workstation.strategy');
  });

  it('keeps column choice, deletions, imports, and color preference without touching the account', () => {
    const account = { positions: [{ id: 'p1' }], trades: [{ id: 't1' }] };
    const spec = importStrategyText(sampleText);
    expect(spec.ok).toBe(true);
    if (!spec.ok) return;
    const saved = {
      settings: { upColor: 'green' as const, positionColumns: ['margin', 'liq', 'nope'] },
      deletedIds: ['m1_break', 'm1_break', 3],
      imports: [spec.spec, { format: 'nope' }],
      account,
    };
    expect(sanitizePositionColumns(saved.settings.positionColumns)).toEqual(['symbol', 'margin', 'liq']);
    expect(sanitizePositionColumns(undefined)).toEqual(DEFAULT_POSITION_COLUMNS);
    expect(sanitizeDeletedIds(saved.deletedIds)).toEqual(['m1_break']);
    expect(readImportList(saved.imports).map((item) => item.id)).toEqual(['imp_close_above_sma']);
    expect(saved.account.positions).toHaveLength(1);
    expect(saved.account.trades).toHaveLength(1);
    expect(saved.settings.upColor).toBe('green');
  });

  it('keeps live and testnet orders disabled', () => {
    expect(LIVE_TRADING.realOrders).toBe(false);
    expect(LIVE_TRADING.testnetOrders).toBe(false);
    expect(LIVE_TRADING.asksForApiKeys).toBe(false);
  });
});

describe('paper liquidation estimate', () => {
  it('uses isolated margin over quantity and does not invent a maintenance rate', () => {
    expect(paperLiquidation({ side: 'long', entry: 100, qty: 1, margin: 10 })).toBeCloseTo(90);
    expect(paperLiquidation({ side: 'short', entry: 100, qty: 2, margin: 20 })).toBeCloseTo(110);
    expect(paperLiquidation({ side: 'long', entry: 100, qty: 1, margin: 100 })).toBeNull();
    expect(liquidationDistance('long', 100, 90)).toBeCloseTo(0.1);
    expect(marginRatio(10, 0, 1, 100)).toBeCloseTo(0.1);
  });
});
