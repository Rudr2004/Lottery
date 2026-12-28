import { sellLine, validateLine, type BetLineInput, type BetType, type PayoutTable, type SoldLine } from '../../src/bets';
import { DEFAULT_SETTINGS, type RulesSettings } from '../../src/settings';

/** Seed payouts from the brief: singles 60/8/4, pairs 1000/1000/100, triple 20000, 2-of-3 100. */
export const SEED_PAYOUTS: PayoutTable = {
  single: { first: 60n, second: 8n, third: 4n },
  pair: { firstSecond: 1000n, firstThird: 1000n, secondThird: 100n },
  triple: { all: 20000n, twoOfThree: 100n, twoOfThreeEnabled: true },
};

/**
 * Every multiplier distinct, so a test catches a mix-up between positions or combinations that
 * the seed table (where 1st-2nd = 1st-3rd) would hide.
 */
export const PROBE_PAYOUTS: PayoutTable = {
  single: { first: 60n, second: 8n, third: 4n },
  pair: { firstSecond: 1000n, firstThird: 700n, secondThird: 100n },
  triple: { all: 20000n, twoOfThree: 150n, twoOfThreeEnabled: true },
};

export const pesos = (n: number): bigint => BigInt(n) * 100n;

/** Validates and sells a line; throws if the input is invalid (test helper). */
export function sold(
  betType: BetType,
  numbers: readonly number[],
  stake: bigint,
  table: PayoutTable = PROBE_PAYOUTS,
  settings: RulesSettings = DEFAULT_SETTINGS,
): SoldLine {
  const input: BetLineInput = { betType, numbers, stake };
  const result = validateLine(input, settings);
  if (!result.ok) throw new Error(`invalid test line: ${result.error.join(', ')}`);
  return sellLine(result.value, table);
}
