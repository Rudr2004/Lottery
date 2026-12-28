/**
 * Independent brute-force reference for the prize rules, written directly from the wording of the
 * brief and deliberately structured differently from src/prizes.ts. Used only by tests.
 *
 * - Single on n: stake × sum (or best, per `singleRepeatMode`) of the single payout of every
 *   position p where rp = n.
 * - Pair {a, b}: look at every ordered pair of distinct positions (i, j) with ri = a and rj = b;
 *   each one identifies a position combination; pay the single highest such combination.
 * - Triple: count how many of its numbers appear anywhere in the results: 3 → full payout,
 *   2 → 2-of-3 payout if switched on, otherwise 0.
 */
import type { SoldLine } from '../../src/bets';
import type { DrawResults } from '../../src/prizes';
import type { SingleRepeatMode } from '../../src/settings';

export function referencePrize(line: SoldLine, results: DrawResults, singleRepeatMode: SingleRepeatMode): bigint {
  let multiplier = 0n;

  if (line.betType === 'SINGLE') {
    const byPosition = [line.payouts.first, line.payouts.second, line.payouts.third];
    const n = line.numbers[0];
    const matches: bigint[] = [];
    for (let p = 0; p < 3; p++) {
      if (results[p] === n) matches.push(byPosition[p]!);
    }
    if (singleRepeatMode === 'each') {
      for (const m of matches) multiplier += m;
    } else {
      for (const m of matches) if (m > multiplier) multiplier = m;
    }
  } else if (line.betType === 'PAIR') {
    const byCombination: Record<string, bigint> = {
      '0-1': line.payouts.firstSecond,
      '0-2': line.payouts.firstThird,
      '1-2': line.payouts.secondThird,
    };
    const [a, b] = line.numbers;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        if (i !== j && results[i] === a && results[j] === b) {
          const combination = `${Math.min(i, j)}-${Math.max(i, j)}`;
          const payout = byCombination[combination]!;
          if (payout > multiplier) multiplier = payout;
        }
      }
    }
  } else {
    let present = 0;
    for (const x of line.numbers) {
      if (results.includes(x)) present++;
    }
    if (present === 3) multiplier = line.payouts.all;
    else if (present === 2 && line.payouts.twoOfThreeEnabled) multiplier = line.payouts.twoOfThree;
  }

  return line.stake * multiplier;
}
