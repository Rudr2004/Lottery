/**
 * Exhaustive verification of linePrize (rules P-3, P-4, P-5, invariant I-4).
 *
 * The result domain is finite, so for each representative ticket we compare linePrize against the
 * independent reference over EVERY possible result triple (99³ = 970,299 with the default range 1–99),
 * including all triples with repeated numbers. Closed-form winner counts are checked too, so a bug
 * shared by both implementations would still be caught.
 */
import { describe, expect, it } from 'vitest';
import type { BetType, PayoutTable, SoldLine } from '../src/bets';
import { linePrize, type DrawResults } from '../src/prizes';
import { DEFAULT_SETTINGS, type RulesSettings } from '../src/settings';
import { PROBE_PAYOUTS, SEED_PAYOUTS, pesos, sold } from './support/fixtures';
import { referencePrize } from './support/prize-reference';

interface ExhaustiveOutcome {
  evaluated: number;
  mismatches: string[];
  /** How many result triples give each prize amount. */
  prizeCounts: Map<bigint, number>;
}

function runExhaustive(line: SoldLine, settings: RulesSettings): ExhaustiveOutcome {
  const { numberMin: lo, numberMax: hi } = settings;
  const mismatches: string[] = [];
  const prizeCounts = new Map<bigint, number>();
  let evaluated = 0;

  for (let r1 = lo; r1 <= hi; r1++) {
    for (let r2 = lo; r2 <= hi; r2++) {
      for (let r3 = lo; r3 <= hi; r3++) {
        const results: DrawResults = [r1, r2, r3];
        const actual = linePrize(line, results, settings);
        const expected = referencePrize(line, results, settings.singleRepeatMode);
        evaluated++;
        if (actual !== expected && mismatches.length < 5) {
          mismatches.push(`results ${results.join('-')}: linePrize=${actual} reference=${expected}`);
        }
        prizeCounts.set(actual, (prizeCounts.get(actual) ?? 0) + 1);
      }
    }
  }
  return { evaluated, mismatches, prizeCounts };
}

const winners = (o: ExhaustiveOutcome): number => o.evaluated - (o.prizeCounts.get(0n) ?? 0);

const STAKE = pesos(7); // not RD$1, so a missing stake multiplication would show
const TIMEOUT = 120_000;

/** Closed-form counts for a range of N numbers (99 for the default 1–99; 100 for 1–100 and 0–99). */
const winningTriples = (N: number) => ({
  // At least one position equals n.
  SINGLE: N ** 3 - (N - 1) ** 3, // 29,107 for N = 99
  // Both a and b appear (inclusion–exclusion).
  PAIR: N ** 3 - 2 * (N - 1) ** 3 + (N - 2) ** 3, // 588 for N = 99
  // All three appear: the 3! orderings.
  TRIPLE_ALL: 6,
  // Exactly two of the three appear: choose the missing one (3 ways), then results over the other
  // N−1 numbers that contain both remaining ones.
  TRIPLE_TWO: 3 * ((N - 1) ** 3 - 2 * (N - 2) ** 3 + (N - 3) ** 3), // 1,746 for N = 99
});
const rangeSize = (s: RulesSettings): number => s.numberMax - s.numberMin + 1;

interface Case {
  betType: BetType;
  numbers: number[];
}

const DEFAULT_RANGE_CASES: Case[] = [
  { betType: 'SINGLE', numbers: [1] },
  { betType: 'SINGLE', numbers: [50] },
  { betType: 'SINGLE', numbers: [99] },
  { betType: 'PAIR', numbers: [1, 2] },
  { betType: 'PAIR', numbers: [1, 99] },
  { betType: 'PAIR', numbers: [45, 27] }, // entered unsorted
  { betType: 'PAIR', numbers: [98, 99] },
  { betType: 'TRIPLE', numbers: [1, 2, 3] },
  { betType: 'TRIPLE', numbers: [99, 50, 1] }, // entered unsorted
  { betType: 'TRIPLE', numbers: [97, 98, 99] },
];

function checkCounts(betType: BetType, outcome: ExhaustiveOutcome, table: PayoutTable, settings: RulesSettings): void {
  const WINNING_TRIPLES = winningTriples(rangeSize(settings));
  switch (betType) {
    case 'SINGLE':
      expect(winners(outcome)).toBe(WINNING_TRIPLES.SINGLE);
      break;
    case 'PAIR':
      expect(winners(outcome)).toBe(WINNING_TRIPLES.PAIR);
      break;
    case 'TRIPLE':
      expect(outcome.prizeCounts.get(STAKE * table.triple.all)).toBe(WINNING_TRIPLES.TRIPLE_ALL);
      if (table.triple.twoOfThreeEnabled) {
        expect(outcome.prizeCounts.get(STAKE * table.triple.twoOfThree)).toBe(WINNING_TRIPLES.TRIPLE_TWO);
        expect(winners(outcome)).toBe(WINNING_TRIPLES.TRIPLE_ALL + WINNING_TRIPLES.TRIPLE_TWO);
      } else {
        expect(winners(outcome)).toBe(WINNING_TRIPLES.TRIPLE_ALL);
      }
      break;
  }
}

describe('linePrize matches the reference over every result triple (1–99, default settings)', () => {
  for (const { betType, numbers } of DEFAULT_RANGE_CASES) {
    it(
      `${betType} ${numbers.join('-')}`,
      () => {
        const line = sold(betType, numbers, STAKE, PROBE_PAYOUTS);
        const outcome = runExhaustive(line, DEFAULT_SETTINGS);
        expect(outcome.evaluated).toBe(970_299);
        expect(outcome.mismatches).toEqual([]);
        checkCounts(betType, outcome, PROBE_PAYOUTS, DEFAULT_SETTINGS);
      },
      TIMEOUT,
    );
  }
});

describe('linePrize matches the reference under other settings and payouts', () => {
  const best: RulesSettings = { ...DEFAULT_SETTINGS, singleRepeatMode: 'best' };
  const noTwoOfThree: PayoutTable = { ...PROBE_PAYOUTS, triple: { ...PROBE_PAYOUTS.triple, twoOfThreeEnabled: false } };
  const zeroTo99: RulesSettings = { ...DEFAULT_SETTINGS, numberMin: 0, numberMax: 99 };
  const oneTo100: RulesSettings = { ...DEFAULT_SETTINGS, numberMax: 100 };

  const variants: { name: string; betType: BetType; numbers: number[]; table: PayoutTable; settings: RulesSettings }[] = [
    { name: 'singleRepeatMode=best, SINGLE 1', betType: 'SINGLE', numbers: [1], table: PROBE_PAYOUTS, settings: best },
    { name: 'singleRepeatMode=best, SINGLE 99', betType: 'SINGLE', numbers: [99], table: PROBE_PAYOUTS, settings: best },
    { name: '2-of-3 switched off, TRIPLE 1-50-99', betType: 'TRIPLE', numbers: [1, 50, 99], table: noTwoOfThree, settings: DEFAULT_SETTINGS },
    { name: 'seed payouts (1-2 = 1-3), PAIR 1-99', betType: 'PAIR', numbers: [1, 99], table: SEED_PAYOUTS, settings: DEFAULT_SETTINGS },
    { name: 'seed payouts, TRIPLE 1-2-3', betType: 'TRIPLE', numbers: [1, 2, 3], table: SEED_PAYOUTS, settings: DEFAULT_SETTINGS },
    { name: 'range 0–99, SINGLE 0', betType: 'SINGLE', numbers: [0], table: PROBE_PAYOUTS, settings: zeroTo99 },
    { name: 'range 0–99, PAIR 0-99', betType: 'PAIR', numbers: [0, 99], table: PROBE_PAYOUTS, settings: zeroTo99 },
    { name: 'range 0–99, TRIPLE 0-1-99', betType: 'TRIPLE', numbers: [0, 1, 99], table: PROBE_PAYOUTS, settings: zeroTo99 },
    { name: 'range 1–100, SINGLE 100', betType: 'SINGLE', numbers: [100], table: PROBE_PAYOUTS, settings: oneTo100 },
    { name: 'range 1–100, PAIR 99-100', betType: 'PAIR', numbers: [99, 100], table: PROBE_PAYOUTS, settings: oneTo100 },
    { name: 'range 1–100, TRIPLE 98-99-100', betType: 'TRIPLE', numbers: [98, 99, 100], table: PROBE_PAYOUTS, settings: oneTo100 },
  ];

  for (const v of variants) {
    it(
      v.name,
      () => {
        const line = sold(v.betType, v.numbers, STAKE, v.table, v.settings);
        const outcome = runExhaustive(line, v.settings);
        expect(outcome.evaluated).toBe(rangeSize(v.settings) ** 3);
        expect(outcome.mismatches).toEqual([]);
        checkCounts(v.betType, outcome, v.table, v.settings);
      },
      TIMEOUT,
    );
  }
});
