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

/** One number on the watch board (D88): what is bet on it as a quiniela, 0 when nothing. */
export interface WatchNumber {
  readonly number: number;
  /** Quiniela lines on this number. */
  readonly lines: number;
  /** Quiniela stake on this number. */
  readonly stake: Centavos;
  /** What those lines pay if the number comes out 1st: stake × the 1st multiplier. */
  readonly ifFirst: Centavos;
}

/** One combination of a palé or tripleta (numbers sorted) with everything bet on it. */
export interface WatchCombo {
  readonly numbers: readonly number[];
  readonly lines: number;
  readonly stake: Centavos;
  /** What those lines pay at best: stake × the type's top multiplier (palé best pair, tripleta all three). */
  readonly ifHit: Centavos;
}

export interface WatchBoard {
  /** Every playable number from numberMin to numberMax, in order, zeros included. */
  readonly numbers: readonly WatchNumber[];
  /** Palé combinations, most bet first (then by number). */
  readonly pairs: readonly WatchCombo[];
  /** Tripleta combinations, most bet first (then by number). */
  readonly triples: readonly WatchCombo[];
  /** Every stake sold. */
  readonly sales: Centavos;
  readonly lines: number;
}

/** Top multipliers the board needs: quiniela 1st, palé's best pair, tripleta all three. */
export interface WatchMultipliers {
  readonly singleFirst: bigint;
  readonly pairTop: bigint;
  readonly tripleAll: bigint;
}

function combos(lines: readonly ExposureLine[], betType: 'PAIR' | 'TRIPLE', multiplier: bigint): WatchCombo[] {
  const byKey = new Map<string, { numbers: number[]; lines: number; stake: Centavos }>();
  for (const line of lines) {
    if (line.betType !== betType) continue;
    const numbers = [...line.numbers].sort((a, b) => a - b);
    const key = numbers.join('-');
    const acc = byKey.get(key) ?? { numbers, lines: 0, stake: 0n };
    acc.lines += 1;
    acc.stake += line.stake;
    byKey.set(key, acc);
  }
  return [...byKey.values()]
    .map((c) => ({ ...c, ifHit: c.stake * multiplier }))
    .sort((a, b) => (a.stake === b.stake ? a.numbers.join('-').localeCompare(b.numbers.join('-'), 'en', { numeric: true }) : a.stake > b.stake ? -1 : 1));
}

/**
 * D88, the owner's watch screen while a draw is open: across every shop, the quiniela stake on each
 * playable number (0 when nobody bet on it) and the palé and tripleta combinations, most bet first.
 */
export function watchBoard(lines: readonly ExposureLine[], range: { readonly numberMin: number; readonly numberMax: number }, multipliers: WatchMultipliers): WatchBoard {
  const singles = new Map<number, { lines: number; stake: Centavos }>();
  let sales = 0n;
  for (const line of lines) {
    sales += line.stake;
    if (line.betType !== 'SINGLE') continue;
    const n = line.numbers[0]!;
    const acc = singles.get(n) ?? { lines: 0, stake: 0n };
    acc.lines += 1;
    acc.stake += line.stake;
    singles.set(n, acc);
  }
  const numbers: WatchNumber[] = [];
  for (let n = range.numberMin; n <= range.numberMax; n++) {
    const acc = singles.get(n) ?? { lines: 0, stake: 0n };
    numbers.push({ number: n, lines: acc.lines, stake: acc.stake, ifFirst: acc.stake * multipliers.singleFirst });
  }
  return { numbers, pairs: combos(lines, 'PAIR', multipliers.pairTop), triples: combos(lines, 'TRIPLE', multipliers.tripleAll), sales, lines: lines.length };
}