import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sellLine, type BetLine, type PayoutTable, type SoldLine } from '../src/bets';
import { linePrize, potentialWinnings, ticketPrize, validateResults, type DrawResults } from '../src/prizes';
import { DEFAULT_SETTINGS, type RulesSettings } from '../src/settings';
import { PROBE_PAYOUTS, SEED_PAYOUTS, pesos, sold } from './support/fixtures';
import { referencePrize } from './support/prize-reference';

const S = DEFAULT_SETTINGS;
const prize = (line: SoldLine, results: DrawResults, settings: RulesSettings = S): bigint => linePrize(line, results, settings);

describe('linePrize: worked examples from the rules (P-3, P-4, P-5)', () => {
  it('single pays per position, and sums repeated positions in "each" mode', () => {
    const line = sold('SINGLE', [7], pesos(1), SEED_PAYOUTS);
    expect(prize(line, [7, 1, 2])).toBe(pesos(60));
    expect(prize(line, [1, 7, 2])).toBe(pesos(8));
    expect(prize(line, [1, 2, 7])).toBe(pesos(4));
    expect(prize(line, [7, 7, 2])).toBe(pesos(68));
    expect(prize(line, [7, 7, 7])).toBe(pesos(72));
    expect(prize(line, [1, 2, 3])).toBe(0n);
  });

  it('single pays only the best repeated position in "best" mode', () => {
    const line = sold('SINGLE', [7], pesos(1), SEED_PAYOUTS);
    const best = { ...S, singleRepeatMode: 'best' as const };
    expect(prize(line, [7, 7, 7], best)).toBe(pesos(60));
    expect(prize(line, [1, 7, 7], best)).toBe(pesos(8));
  });

  it('pair: 27-45 and 45-27 are the same bet and win in either order', () => {
    const line = sold('PAIR', [45, 27], pesos(1));
    expect(line.numbers).toEqual([27, 45]);
    expect(prize(line, [27, 45, 3])).toBe(pesos(1000)); // 1st-2nd
    expect(prize(line, [45, 27, 3])).toBe(pesos(1000)); // 1st-2nd, reversed
    expect(prize(line, [27, 3, 45])).toBe(pesos(700)); // 1st-3rd
    expect(prize(line, [3, 45, 27])).toBe(pesos(100)); // 2nd-3rd
    expect(prize(line, [27, 3, 4])).toBe(0n); // only one number
  });

  it('pair matching several combinations pays the single highest one, never the sum', () => {
    const line = sold('PAIR', [27, 45], pesos(1));
    expect(prize(line, [27, 27, 45])).toBe(pesos(700)); // 1st-3rd (700) and 2nd-3rd (100)
    expect(prize(line, [27, 45, 45])).toBe(pesos(1000)); // 1st-2nd (1000) and 1st-3rd (700)
    expect(prize(line, [45, 27, 27])).toBe(pesos(1000));
  });

  it('triple: all three, exactly two (switch on/off), fewer', () => {
    const line = sold('TRIPLE', [3, 1, 2], pesos(1));
    expect(prize(line, [2, 3, 1])).toBe(pesos(20000));
    expect(prize(line, [1, 2, 99])).toBe(pesos(150));
    expect(prize(line, [1, 1, 2])).toBe(pesos(150)); // Q13: two distinct numbers present
    expect(prize(line, [1, 1, 1])).toBe(0n);
    expect(prize(line, [1, 50, 60])).toBe(0n);

    const off: PayoutTable = { ...PROBE_PAYOUTS, triple: { ...PROBE_PAYOUTS.triple, twoOfThreeEnabled: false } };
    expect(prize(sold('TRIPLE', [1, 2, 3], pesos(1), off), [1, 2, 99])).toBe(0n);
  });

  it('prize scales with the stake', () => {
    expect(prize(sold('SINGLE', [1], pesos(18), SEED_PAYOUTS), [1, 2, 3])).toBe(pesos(18 * 60));
  });
});

describe('payout snapshot (P-7)', () => {
  it('a sold line keeps its own payouts even if the table object changes later', () => {
    const table = structuredClone(SEED_PAYOUTS) as { single: { first: bigint; second: bigint; third: bigint } } & PayoutTable;
    const bet: BetLine = { betType: 'SINGLE', numbers: [5], stake: pesos(1) };
    const line = sellLine(bet, table);
    table.single.first = 999n;
    expect(prize(line, [5, 1, 2])).toBe(pesos(60));
  });

  it('sellLine copies only the payouts for its own bet type', () => {
    const line = sellLine({ betType: 'PAIR', numbers: [1, 2], stake: pesos(1) }, SEED_PAYOUTS);
    expect(line.payouts).toEqual(SEED_PAYOUTS.pair);
  });
});

describe('potentialWinnings (P-10)', () => {
  it('single: per position, max stacks positions when repeats are allowed in "each" mode', () => {
    const w = potentialWinnings(sold('SINGLE', [1], pesos(2), SEED_PAYOUTS), S);
    expect(w).toEqual({ betType: 'SINGLE', first: pesos(120), second: pesos(16), third: pesos(8), max: pesos(144) });
    expect(potentialWinnings(sold('SINGLE', [1], pesos(2), SEED_PAYOUTS), { ...S, singleRepeatMode: 'best' }).max).toBe(pesos(120));
    expect(potentialWinnings(sold('SINGLE', [1], pesos(2), SEED_PAYOUTS), { ...S, allowRepeatedResults: false }).max).toBe(pesos(120));
  });

  it('pair: per combination', () => {
    expect(potentialWinnings(sold('PAIR', [1, 2], pesos(1)), S)).toEqual({
      betType: 'PAIR',
      firstSecond: pesos(1000),
      firstThird: pesos(700),
      secondThird: pesos(100),
      max: pesos(1000),
    });
  });

  it('triple: full and 2-of-3 (null when switched off)', () => {
    expect(potentialWinnings(sold('TRIPLE', [1, 2, 3], pesos(1)), S)).toEqual({
      betType: 'TRIPLE',
      all: pesos(20000),
      twoOfThree: pesos(150),
      max: pesos(20000),
    });
    const off: PayoutTable = { ...PROBE_PAYOUTS, triple: { ...PROBE_PAYOUTS.triple, twoOfThreeEnabled: false } };
    expect(potentialWinnings(sold('TRIPLE', [1, 2, 3], pesos(1), off), S)).toMatchObject({ twoOfThree: null, max: pesos(20000) });
  });
});

describe('validateResults (P-1, P-2)', () => {
  it('accepts three numbers in range, including repeats by default', () => {
    expect(validateResults([1, 99, 1], S)).toEqual({ ok: true, value: [1, 99, 1] });
    expect(validateResults([1, 100, 1], S)).toEqual({ ok: false, error: 'INVALID_NUMBER' });
  });

  it('rejects out-of-range, non-integer and wrong-length results', () => {
    for (const bad of [[0, 1, 2], [1, 2, 101], [1, 2, 2.5], [1, 2], [1, 2, 3, 4], [1, 2, Number.NaN]]) {
      expect(validateResults(bad, S)).toEqual({ ok: false, error: 'INVALID_NUMBER' });
    }
  });

  it('rejects repeats when allowRepeatedResults is false', () => {
    expect(validateResults([1, 1, 2], { ...S, allowRepeatedResults: false })).toEqual({ ok: false, error: 'DUPLICATE_NUMBERS' });
  });
});

// ---------------------------------------------------------------------------------------------
// Property-based tests (invariant I-4)
// ---------------------------------------------------------------------------------------------

const settingsArb: fc.Arbitrary<RulesSettings> = fc.record({
  singleRepeatMode: fc.constantFrom('each' as const, 'best' as const),
  allowRepeatedResults: fc.boolean(),
}).map((s) => ({ ...S, ...s }));

const multiplierArb = fc.bigInt({ min: 1n, max: 100_000n });
const tableArb: fc.Arbitrary<PayoutTable> = fc.record({
  single: fc.record({ first: multiplierArb, second: multiplierArb, third: multiplierArb }),
  pair: fc.record({ firstSecond: multiplierArb, firstThird: multiplierArb, secondThird: multiplierArb }),
  triple: fc.record({ all: multiplierArb, twoOfThree: multiplierArb, twoOfThreeEnabled: fc.boolean() }),
});

const numberArb = fc.integer({ min: S.numberMin, max: S.numberMax });
const stakeArb = fc.bigInt({ min: 1n, max: 1_000_000n }).map((p) => p * 100n);

const betArb: fc.Arbitrary<BetLine> = fc.oneof(
  fc.tuple(numberArb, stakeArb).map(([n, stake]): BetLine => ({ betType: 'SINGLE', numbers: [n], stake })),
  fc
    .tuple(fc.uniqueArray(numberArb, { minLength: 2, maxLength: 2 }), stakeArb)
    .map(([ns, stake]): BetLine => {
      const [a, b] = [...ns].sort((x, y) => x - y) as [number, number];
      return { betType: 'PAIR', numbers: [a, b], stake };
    }),
  fc
    .tuple(fc.uniqueArray(numberArb, { minLength: 3, maxLength: 3 }), stakeArb)
    .map(([ns, stake]): BetLine => {
      const [a, b, c] = [...ns].sort((x, y) => x - y) as [number, number, number];
      return { betType: 'TRIPLE', numbers: [a, b, c], stake };
    }),
);

/** Results; numbers from the bet are mixed in often so that winning cases are common. */
const resultsFor = (bet: BetLine, settings: RulesSettings): fc.Arbitrary<DrawResults> => {
  const pick = fc.oneof(numberArb, fc.constantFrom(...bet.numbers));
  const triple = fc.tuple(pick, pick, pick);
  return settings.allowRepeatedResults ? triple : triple.filter(([a, b, c]) => a !== b && b !== c && a !== c);
};

const caseArb = fc
  .tuple(settingsArb, tableArb, betArb)
  .chain(([settings, table, bet]) => resultsFor(bet, settings).map((results) => ({ settings, line: sellLine(bet, table), results })));

describe('linePrize properties (I-4)', () => {
  it('prize ≥ 0, and equals the reference implementation', async () => {
    await fc.assert(
      fc.property(caseArb, ({ settings, line, results }) => {
        const p = linePrize(line, results, settings);
        expect(p >= 0n).toBe(true);
        expect(p).toBe(referencePrize(line, results, settings.singleRepeatMode));
      }),
      { numRuns: 5000 },
    );
  });

  it('a line with none of its numbers in the results pays exactly 0', async () => {
    await fc.assert(
      fc.property(settingsArb, tableArb, betArb, fc.tuple(numberArb, numberArb, numberArb), (settings, table, bet, results) => {
        fc.pre(!results.some((r) => bet.numbers.includes(r)));
        expect(linePrize(sellLine(bet, table), results, settings)).toBe(0n);
      }),
      { numRuns: 2000 },
    );
  });

  it('prize never exceeds the potential maximum, and is a whole multiple of the stake', async () => {
    await fc.assert(
      fc.property(caseArb, ({ settings, line, results }) => {
        const p = linePrize(line, results, settings);
        expect(p <= potentialWinnings(line, settings).max).toBe(true);
        expect(p % line.stake).toBe(0n);
      }),
      { numRuns: 5000 },
    );
  });

  it('pair and triple prizes are one of the printed potential amounts (or 0)', async () => {
    await fc.assert(
      fc.property(caseArb, ({ settings, line, results }) => {
        const p = linePrize(line, results, settings);
        const w = potentialWinnings(line, settings);
        if (w.betType === 'PAIR') expect([0n, w.firstSecond, w.firstThird, w.secondThird]).toContain(p);
        if (w.betType === 'TRIPLE') expect([0n, w.all, w.twoOfThree ?? 0n]).toContain(p);
      }),
      { numRuns: 3000 },
    );
  });

  it('the order of the result positions does not matter for triples', async () => {
    await fc.assert(
      fc.property(caseArb, ({ settings, line, results }) => {
        fc.pre(line.betType === 'TRIPLE');
        const [a, b, c] = results;
        expect(linePrize(line, [c, a, b], settings)).toBe(linePrize(line, results, settings));
      }),
      { numRuns: 2000 },
    );
  });

  it('ticket prize (and so draw payout) is exactly the sum of its line prizes', async () => {
    await fc.assert(
      fc.property(settingsArb, tableArb, fc.array(betArb, { minLength: 1, maxLength: 20 }), fc.tuple(numberArb, numberArb, numberArb), (settings, table, bets, results) => {
        const lines = bets.map((bet) => sellLine(bet, table));
        const sum = lines.reduce((acc, line) => acc + linePrize(line, results, settings), 0n);
        expect(ticketPrize(lines, results, settings)).toBe(sum);
      }),
      { numRuns: 1000 },
    );
  });
});
