import type { BetType } from './bets';
import type { Centavos } from './money';

/** One sold line as the exposure view needs it. */
export interface ExposureLine {
  readonly betType: BetType;
  readonly numbers: readonly number[];
  readonly stake: Centavos;
}

/** How much is bet on one number across a draw's lines. */
export interface NumberExposure {
  readonly number: number;
  /** Lines that contain the number (one line counts once, whatever its bet type). */
  readonly lines: number;
  /** Stake on quiniela lines of this number. */
  readonly single: Centavos;
  /** Stake on palé lines that contain this number. */
  readonly pair: Centavos;
  /** Stake on tripleta lines that contain this number. */
  readonly triple: Centavos;
  /** single + pair + triple. */
  readonly total: Centavos;
  /** What the quiniela lines on this number pay if it comes out 1st: single × the 1st multiplier. */
  readonly singleIfFirst: Centavos;
}

interface Accumulator {
  lines: number;
  single: Centavos;
  pair: Centavos;
  triple: Centavos;
}

/**
 * A6 (results, D86): the numbers bet most in a draw, for the admin entering results. A line's
 * whole stake counts toward every number it contains (a RD$10 palé on 12-34 adds RD$10 to 12 and
 * RD$10 to 34), so the figure is the exposure on each number and the totals across numbers do not
 * add up to sales.
 * Sorted by total, highest first, then by number. `firstMultiplier` is the draw's quiniela 1st
 * payout: payouts are locked once the draw opens (P-8), so every sold line carries the same one.
 */
export function numberExposure(lines: readonly ExposureLine[], firstMultiplier: bigint): NumberExposure[] {
  const byNumber = new Map<number, Accumulator>();
  for (const line of lines) {
    // A number appears once per line (DUPLICATE_NUMBERS), but count it once even if it did not.
    for (const number of new Set(line.numbers)) {
      let acc = byNumber.get(number);
      if (!acc) {
        acc = { lines: 0, single: 0n, pair: 0n, triple: 0n };
        byNumber.set(number, acc);
      }
      acc.lines += 1;
      if (line.betType === 'SINGLE') acc.single += line.stake;
      else if (line.betType === 'PAIR') acc.pair += line.stake;
      else acc.triple += line.stake;
    }
  }
  return [...byNumber.entries()]
    .map(([number, acc]) => ({
      number,
      lines: acc.lines,
      single: acc.single,
      pair: acc.pair,
      triple: acc.triple,
      total: acc.single + acc.pair + acc.triple,
      singleIfFirst: acc.single * firstMultiplier,
    }))
    .sort((a, b) => (a.total === b.total ? a.number - b.number : a.total > b.total ? -1 : 1));
}
