import { isNumberInRange, type SoldLine } from './bets';
import { maxCentavos, sumCentavos, type Centavos, type Multiplier } from './money';
import { err, ok, type Result } from './result';
import type { RulesSettings } from './settings';

/** The three results of a draw: [1st, 2nd, 3rd]. */
export type DrawResults = readonly [number, number, number];

/** Validates entered results: three numbers in range; repeats only if the setting allows them. */
export function validateResults(
  results: readonly number[],
  settings: RulesSettings,
): Result<DrawResults, 'INVALID_NUMBER' | 'DUPLICATE_NUMBERS'> {
  if (results.length !== 3 || !results.every((n) => isNumberInRange(n, settings))) return err('INVALID_NUMBER');
  if (!settings.allowRepeatedResults && new Set(results).size !== 3) return err('DUPLICATE_NUMBERS');
  return ok([results[0]!, results[1]!, results[2]!]);
}

function maxMultiplier(values: readonly Multiplier[]): Multiplier {
  let best = 0n;
  for (const v of values) if (v > best) best = v;
  return best;
}

/**
 * The prize of one sold line for the given results, computed only from the line's payout snapshot.
 *
 * - Single on n: stake × (sum of the payouts of every position holding n), or the highest one
 *   when `singleRepeatMode` is `best`.
 * - Pair {a, b}: stake × the highest payout among the position combinations (1-2, 1-3, 2-3) that
 *   hold exactly a and b. Never the sum.
 * - Triple: all three numbers among the results → stake × full payout; exactly two → stake ×
 *   2-of-3 payout if the snapshot has it switched on; otherwise 0.
 *
 * A losing line returns exactly 0n.
 */
export function linePrize(line: SoldLine, results: DrawResults, settings: RulesSettings): Centavos {
  const [r1, r2, r3] = results;

  switch (line.betType) {
    case 'SINGLE': {
      const [n] = line.numbers;
      const { first, second, third } = line.payouts;
      const matched: Multiplier[] = [];
      if (r1 === n) matched.push(first);
      if (r2 === n) matched.push(second);
      if (r3 === n) matched.push(third);
      const multiplier = settings.singleRepeatMode === 'each' ? matched.reduce((sum, m) => sum + m, 0n) : maxMultiplier(matched);
      return line.stake * multiplier;
    }

    case 'PAIR': {
      const [a, b] = line.numbers;
      const holds = (x: number, y: number): boolean => (x === a && y === b) || (x === b && y === a);
      const { firstSecond, firstThird, secondThird } = line.payouts;
      const matched: Multiplier[] = [];
      if (holds(r1, r2)) matched.push(firstSecond);
      if (holds(r1, r3)) matched.push(firstThird);
      if (holds(r2, r3)) matched.push(secondThird);
      return line.stake * maxMultiplier(matched);
    }

    case 'TRIPLE': {
      const present = line.numbers.filter((n) => n === r1 || n === r2 || n === r3).length;
      if (present === 3) return line.stake * line.payouts.all;
      if (present === 2 && line.payouts.twoOfThreeEnabled) return line.stake * line.payouts.twoOfThree;
      return 0n;
    }
  }
}

/** Total prize of a ticket: the sum of its line prizes. */
export function ticketPrize(lines: readonly SoldLine[], results: DrawResults, settings: RulesSettings): Centavos {
  return sumCentavos(lines.map((line) => linePrize(line, results, settings)));
}

/** What a line could win, as printed on the ticket. `max` is the largest prize the line can pay. */
export type PotentialWinnings =
  | { readonly betType: 'SINGLE'; readonly first: Centavos; readonly second: Centavos; readonly third: Centavos; readonly max: Centavos }
  | {
      readonly betType: 'PAIR';
      readonly firstSecond: Centavos;
      readonly firstThird: Centavos;
      readonly secondThird: Centavos;
      readonly max: Centavos;
    }
  | { readonly betType: 'TRIPLE'; readonly all: Centavos; readonly twoOfThree: Centavos | null; readonly max: Centavos };

export function potentialWinnings(line: SoldLine, settings: RulesSettings): PotentialWinnings {
  const { stake } = line;
  switch (line.betType) {
    case 'SINGLE': {
      const first = stake * line.payouts.first;
      const second = stake * line.payouts.second;
      const third = stake * line.payouts.third;
      // The same number in several positions can only add up when repeats are allowed and paid "each".
      const stacked = settings.allowRepeatedResults && settings.singleRepeatMode === 'each';
      const max = stacked ? first + second + third : maxCentavos(first, maxCentavos(second, third));
      return { betType: 'SINGLE', first, second, third, max };
    }
    case 'PAIR': {
      const firstSecond = stake * line.payouts.firstSecond;
      const firstThird = stake * line.payouts.firstThird;
      const secondThird = stake * line.payouts.secondThird;
      return { betType: 'PAIR', firstSecond, firstThird, secondThird, max: maxCentavos(firstSecond, maxCentavos(firstThird, secondThird)) };
    }
    case 'TRIPLE': {
      const all = stake * line.payouts.all;
      const twoOfThree = line.payouts.twoOfThreeEnabled ? stake * line.payouts.twoOfThree : null;
      return { betType: 'TRIPLE', all, twoOfThree, max: twoOfThree === null ? all : maxCentavos(all, twoOfThree) };
    }
  }
}
