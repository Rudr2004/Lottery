import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BET_TYPES, type BetType } from '../src/bets';
import { numberExposure, type ExposureLine } from '../src/exposure';
import { pesos } from './support/fixtures';

const line = (betType: BetType, numbers: number[], stakePesos: number): ExposureLine => ({ betType, numbers, stake: pesos(stakePesos) });

describe('numberExposure (A6 results, D86)', () => {
  it('counts each line’s whole stake toward every number in it, split by bet type', () => {
    const stats = numberExposure(
      [line('SINGLE', [7], 20), line('SINGLE', [7], 5), line('PAIR', [7, 12], 10), line('TRIPLE', [7, 12, 34], 2), line('SINGLE', [34], 40)],
      60n,
    );
    expect(stats).toEqual([
      { number: 34, lines: 2, single: pesos(40), pair: 0n, triple: pesos(2), total: pesos(42), singleIfFirst: pesos(2400) },
      { number: 7, lines: 4, single: pesos(25), pair: pesos(10), triple: pesos(2), total: pesos(37), singleIfFirst: pesos(1500) },
      { number: 12, lines: 2, single: 0n, pair: pesos(10), triple: pesos(2), total: pesos(12), singleIfFirst: 0n },
    ]);
  });

  it('equal totals are ordered by number; an empty draw has no rows', () => {
    expect(numberExposure([line('SINGLE', [50], 5), line('SINGLE', [3], 5)], 60n).map((s) => s.number)).toEqual([3, 50]);
    expect(numberExposure([], 60n)).toEqual([]);
  });

  it('properties: totals add up per number, every line is counted once per number, the order is by total', async () => {
    const lines = fc.array(
      fc.constantFrom(...BET_TYPES).chain((betType) =>
        fc
          .uniqueArray(fc.integer({ min: 1, max: 99 }), { minLength: BET_TYPES.indexOf(betType) + 1, maxLength: BET_TYPES.indexOf(betType) + 1 })
          .chain((numbers) => fc.integer({ min: 1, max: 5000 }).map((p) => line(betType, numbers, p))),
      ),
      { maxLength: 60 },
    );
    await fc.assert(
      fc.property(lines, fc.bigInt({ min: 1n, max: 100n }), (sold, first) => {
        const stats = numberExposure(sold, first);
        for (const s of stats) {
          expect(s.total).toBe(s.single + s.pair + s.triple);
          expect(s.singleIfFirst).toBe(s.single * first);
          const containing = sold.filter((l) => l.numbers.includes(s.number));
          expect(s.lines).toBe(containing.length);
          expect(s.total).toBe(containing.reduce((sum, l) => sum + l.stake, 0n));
        }
        // Every number of every line has a row, and no row is invented.
        expect(stats.map((s) => s.number).sort((a, b) => a - b)).toEqual([...new Set(sold.flatMap((l) => l.numbers))].sort((a, b) => a - b));
        for (let i = 1; i < stats.length; i++) expect(stats[i - 1]!.total >= stats[i]!.total).toBe(true);
      }),
    );
  });
});
