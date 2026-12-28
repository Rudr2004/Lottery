import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BetLine } from '../src/bets';
import {
  available,
  checkLimitChange,
  checkLimits,
  compareLimitKeyIds,
  effectiveLimit,
  limitKey,
  limitKeys,
  type CounterState,
  type LimitDemand,
} from '../src/limits';
import { DEFAULT_SETTINGS } from '../src/settings';
import { pesos } from './support/fixtures';

const single = (n: number, stake: bigint): BetLine => ({ betType: 'SINGLE', numbers: [n], stake });
const pair = (a: number, b: number, stake: bigint): BetLine => ({ betType: 'PAIR', numbers: [a, b], stake });

const counters = (entries: [string, CounterState][]): Map<string, CounterState> => new Map(entries);
const bigDraw: CounterState = { limit: pesos(50_000), consumed: 0n };

describe('limit keys (L-1)', () => {
  it('builds canonical ids whose string order is numeric order', () => {
    expect(limitKey('SINGLE', [1]).id).toBe('SINGLE:001');
    expect(limitKey('PAIR', [27, 45]).id).toBe('PAIR:027-045');
    expect(compareLimitKeyIds(limitKey('SINGLE', [9]).id, limitKey('SINGLE', [10]).id)).toBe(-1);
    expect(compareLimitKeyIds(limitKey('SINGLE', [100]).id, limitKey('SINGLE', [99]).id)).toBe(1);
  });

  it('groups lines on the same key, adds their stakes, and sorts in lock order', () => {
    const demands = limitKeys([single(10, pesos(5)), pair(1, 2, pesos(1)), single(9, pesos(2)), single(10, pesos(3))]);
    expect(demands.map((d) => [d.key.id, d.amount, d.lineIndexes])).toEqual([
      ['PAIR:001-002', pesos(1), [1]],
      ['SINGLE:009', pesos(2), [2]],
      ['SINGLE:010', pesos(8), [0, 3]],
    ]);
  });

  it('lock order does not depend on the order of lines on the ticket (deadlock freedom)', async () => {
    const lineArb = fc.oneof(
      fc.tuple(fc.integer({ min: 1, max: 100 })).map(([n]) => single(n, pesos(1))),
      fc.uniqueArray(fc.integer({ min: 1, max: 100 }), { minLength: 2, maxLength: 2 }).map(([a, b]) => pair(Math.min(a!, b!), Math.max(a!, b!), pesos(1))),
    );
    await fc.assert(
      fc.property(fc.array(lineArb, { minLength: 1, maxLength: 15 }), (lines) => {
        const ids = limitKeys(lines).map((d) => d.key.id);
        const reversedIds = limitKeys([...lines].reverse()).map((d) => d.key.id);
        expect(reversedIds).toEqual(ids);
        expect([...ids].sort(compareLimitKeyIds)).toEqual(ids);
        expect(new Set(ids).size).toBe(ids.length);
      }),
    );
  });
});

describe('effectiveLimit (L-2)', () => {
  const defaults = { SINGLE: pesos(20), PAIR: pesos(10), TRIPLE: pesos(5) };
  it('uses the override when there is one, else the bet type default', () => {
    expect(effectiveLimit('PAIR', defaults)).toBe(pesos(10));
    expect(effectiveLimit('SINGLE', defaults, pesos(3))).toBe(pesos(3));
  });
});

describe('checkLimits (L-3..L-6, I-1)', () => {
  it('the demo scenario: RD$18 sold on 01 with limit RD$20, RD$5 more is rejected with RD$2 available', () => {
    const demands = limitKeys([single(1, pesos(5))]);
    const result = checkLimits({ demands, keyCounters: counters([['SINGLE:001', { limit: pesos(20), consumed: pesos(18) }]]), drawCounter: bigDraw });
    expect(result).toEqual({ ok: false, error: { lineFailures: [{ lineIndex: 0, keyId: 'SINGLE:001', available: pesos(2) }], drawFailure: null } });
  });

  it('accepts a sale that exactly reaches the limit', () => {
    const demands = limitKeys([single(1, pesos(2))]);
    expect(checkLimits({ demands, keyCounters: counters([['SINGLE:001', { limit: pesos(20), consumed: pesos(18) }]]), drawCounter: bigDraw }).ok).toBe(true);
  });

  it('two lines on the same key are checked together and both are reported', () => {
    const demands = limitKeys([single(1, pesos(12)), single(2, pesos(1)), single(1, pesos(10))]);
    const result = checkLimits({
      demands,
      keyCounters: counters([
        ['SINGLE:001', { limit: pesos(20), consumed: 0n }],
        ['SINGLE:002', { limit: pesos(20), consumed: 0n }],
      ]),
      drawCounter: bigDraw,
    });
    expect(result).toEqual({
      ok: false,
      error: {
        lineFailures: [
          { lineIndex: 0, keyId: 'SINGLE:001', available: pesos(20) },
          { lineIndex: 2, keyId: 'SINGLE:001', available: pesos(20) },
        ],
        drawFailure: null,
      },
    });
  });

  it('rejects when the draw total limit would be exceeded, reporting what is left', () => {
    const demands = limitKeys([single(1, pesos(5)), single(2, pesos(5))]);
    const result = checkLimits({
      demands,
      keyCounters: counters([
        ['SINGLE:001', { limit: pesos(20), consumed: 0n }],
        ['SINGLE:002', { limit: pesos(20), consumed: 0n }],
      ]),
      drawCounter: { limit: pesos(100), consumed: pesos(93) },
    });
    expect(result).toEqual({ ok: false, error: { lineFailures: [], drawFailure: { available: pesos(7) } } });
  });

  it('applies to the stake, not the payout: a huge-payout triple within its stake limit passes', () => {
    const demands = limitKeys([{ betType: 'TRIPLE', numbers: [1, 2, 3], stake: pesos(20) }]);
    expect(checkLimits({ demands, keyCounters: counters([['TRIPLE:001-002-003', { limit: pesos(20), consumed: 0n }]]), drawCounter: bigDraw }).ok).toBe(true);
  });

  it('throws if the caller forgot to load a counter (programming error, not a business outcome)', () => {
    expect(() => checkLimits({ demands: limitKeys([single(1, pesos(1))]), keyCounters: new Map(), drawCounter: bigDraw })).toThrow(/SINGLE:001/);
  });

  it('property: accepted ⇔ every counter stays within its limit after the sale (I-1)', async () => {
    const amount = fc.bigInt({ min: 0n, max: 50n }).map((p) => p * 100n);
    const caseArb = fc
      .array(fc.tuple(fc.integer({ min: 1, max: 6 }), fc.bigInt({ min: 1n, max: 30n }).map((p) => p * 100n)), { minLength: 1, maxLength: 8 })
      .chain((rawLines) => {
        const lines = rawLines.map(([n, stake]) => single(n, stake));
        const demands = limitKeys(lines);
        const counterArb = fc.tuple(amount, amount).map(([a, b]): CounterState => ({ limit: a > b ? a : b, consumed: a > b ? b : a }));
        return fc.record({
          demands: fc.constant(demands),
          keyStates: fc.array(counterArb, { minLength: demands.length, maxLength: demands.length }),
          drawCounter: fc.tuple(fc.bigInt({ min: 0n, max: 300n }), fc.bigInt({ min: 0n, max: 300n })).map(([a, b]) => ({ limit: (a > b ? a : b) * 100n, consumed: (a > b ? b : a) * 100n })),
        });
      });

    await fc.assert(
      fc.property(caseArb, ({ demands, keyStates, drawCounter }) => {
        const keyCounters = new Map(demands.map((d: LimitDemand, i) => [d.key.id, keyStates[i]!]));
        const result = checkLimits({ demands, keyCounters, drawCounter });
        const total = demands.reduce((s, d) => s + d.amount, 0n);
        const keysFit = demands.every((d) => keyCounters.get(d.key.id)!.consumed + d.amount <= keyCounters.get(d.key.id)!.limit);
        const drawFits = drawCounter.consumed + total <= drawCounter.limit;
        expect(result.ok).toBe(keysFit && drawFits);
        if (!result.ok) {
          const failingIds = new Set(result.error.lineFailures.map((f) => f.keyId));
          for (const d of demands) {
            const c = keyCounters.get(d.key.id)!;
            expect(failingIds.has(d.key.id)).toBe(c.consumed + d.amount > c.limit);
          }
          for (const f of result.error.lineFailures) expect(f.available).toBe(available(keyCounters.get(f.keyId)!));
          expect(result.error.drawFailure !== null).toBe(!drawFits);
        }
      }),
      { numRuns: 3000 },
    );
  });
});

describe('checkLimitChange (L-7)', () => {
  const S = DEFAULT_SETTINGS;
  const change = (overrides: Partial<Parameters<typeof checkLimitChange>[0]>) =>
    checkLimitChange({ drawStatus: 'OPEN', currentLimit: pesos(20), proposedLimit: pesos(30), consumed: pesos(18), ...overrides }, S);

  it('allows raising a limit while open', () => {
    expect(change({}).ok).toBe(true);
  });

  it('rejects lowering below what is sold, and allows lowering exactly to it (Q6 default)', () => {
    expect(change({ proposedLimit: pesos(17) })).toEqual({ ok: false, error: 'LIMIT_BELOW_CONSUMED' });
    expect(change({ proposedLimit: pesos(18) }).ok).toBe(true);
  });

  it('rejects any decrease while open when the setting forbids it', () => {
    expect(checkLimitChange({ drawStatus: 'OPEN', currentLimit: pesos(20), proposedLimit: pesos(19), consumed: 0n }, { ...S, allowLimitDecreaseWhileOpen: false })).toEqual({
      ok: false,
      error: 'LIMIT_DECREASE_NOT_ALLOWED',
    });
    expect(checkLimitChange({ drawStatus: 'DRAFT', currentLimit: pesos(20), proposedLimit: pesos(19), consumed: 0n }, { ...S, allowLimitDecreaseWhileOpen: false }).ok).toBe(true);
  });

  it('rejects limits that are not positive whole pesos', () => {
    for (const proposedLimit of [0n, -100n, 150n]) expect(change({ proposedLimit, consumed: 0n })).toEqual({ ok: false, error: 'INVALID_LIMIT' });
  });

  it('rejects changes once the draw is closed', () => {
    expect(change({ drawStatus: 'CLOSED' })).toEqual({ ok: false, error: 'DRAW_NOT_OPEN' });
    expect(change({ drawStatus: 'RESULTS_ENTERED' })).toEqual({ ok: false, error: 'DRAW_NOT_OPEN' });
  });
});
