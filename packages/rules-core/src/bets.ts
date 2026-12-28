import { isPositiveWholePesos, type Centavos, type Multiplier } from './money';
import { err, ok, type Result } from './result';
import type { RulesSettings } from './settings';

export const BET_TYPES = ['SINGLE', 'PAIR', 'TRIPLE'] as const;
/** SINGLE = quiniela, PAIR = palé, TRIPLE = tripleta. */
export type BetType = (typeof BET_TYPES)[number];

export const NUMBERS_PER_BET: Readonly<Record<BetType, number>> = { SINGLE: 1, PAIR: 2, TRIPLE: 3 };

// ---------------------------------------------------------------------------------------------
// Payouts
// ---------------------------------------------------------------------------------------------

export interface SinglePayouts {
  readonly first: Multiplier;
  readonly second: Multiplier;
  readonly third: Multiplier;
}

export interface PairPayouts {
  readonly firstSecond: Multiplier;
  readonly firstThird: Multiplier;
  readonly secondThird: Multiplier;
}

export interface TriplePayouts {
  readonly all: Multiplier;
  readonly twoOfThree: Multiplier;
  /** Per-draw switch. When false, a triple with exactly two numbers among the results pays 0. */
  readonly twoOfThreeEnabled: boolean;
}

/** The payouts an admin sets on a draw. Locked once the draw opens. */
export interface PayoutTable {
  readonly single: SinglePayouts;
  readonly pair: PairPayouts;
  readonly triple: TriplePayouts;
}

/** Every payout must be a positive whole multiplier; 2-of-3 may be 0 only when it is switched off. */
export function validatePayoutTable(table: PayoutTable): Result<PayoutTable, 'INVALID_PAYOUT'> {
  const { single, pair, triple } = table;
  const required = [single.first, single.second, single.third, pair.firstSecond, pair.firstThird, pair.secondThird, triple.all];
  if (required.some((m) => m <= 0n)) return err('INVALID_PAYOUT');
  if (triple.twoOfThreeEnabled ? triple.twoOfThree <= 0n : triple.twoOfThree < 0n) return err('INVALID_PAYOUT');
  return ok(table);
}

// ---------------------------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------------------------

/** A validated bet line: numbers distinct, in range and sorted ascending; stake in whole pesos. */
export type BetLine =
  | { readonly betType: 'SINGLE'; readonly numbers: readonly [number]; readonly stake: Centavos }
  | { readonly betType: 'PAIR'; readonly numbers: readonly [number, number]; readonly stake: Centavos }
  | { readonly betType: 'TRIPLE'; readonly numbers: readonly [number, number, number]; readonly stake: Centavos };

/** A sold line: the bet plus the snapshot of the payouts in force when it was sold. */
export type SoldLine =
  | (Extract<BetLine, { betType: 'SINGLE' }> & { readonly payouts: SinglePayouts })
  | (Extract<BetLine, { betType: 'PAIR' }> & { readonly payouts: PairPayouts })
  | (Extract<BetLine, { betType: 'TRIPLE' }> & { readonly payouts: TriplePayouts });

/** Snapshots the payouts for this line's bet type from the draw's payout table. */
export function sellLine(line: BetLine, table: PayoutTable): SoldLine {
  switch (line.betType) {
    case 'SINGLE':
      return { ...line, payouts: { ...table.single } };
    case 'PAIR':
      return { ...line, payouts: { ...table.pair } };
    case 'TRIPLE':
      return { ...line, payouts: { ...table.triple } };
  }
}

// ---------------------------------------------------------------------------------------------
// Ticket validation
// ---------------------------------------------------------------------------------------------

/** Unvalidated line as received from a client. */
export interface BetLineInput {
  readonly betType: BetType;
  readonly numbers: readonly number[];
  readonly stake: Centavos;
}

export type LineErrorCode = 'INVALID_NUMBER' | 'DUPLICATE_NUMBERS' | 'INVALID_STAKE';

export interface LineError {
  readonly lineIndex: number;
  readonly code: LineErrorCode;
}

export type TicketValidationError =
  | { readonly code: 'EMPTY_TICKET' }
  | { readonly code: 'TOO_MANY_LINES'; readonly max: number }
  | { readonly code: 'INVALID_LINES'; readonly lines: readonly LineError[] };

export function isNumberInRange(n: number, settings: RulesSettings): boolean {
  return Number.isInteger(n) && n >= settings.numberMin && n <= settings.numberMax;
}

/**
 * Validates one line and normalises it (numbers sorted ascending, so 45-27 becomes 27-45).
 * Returns every problem found on the line.
 */
export function validateLine(input: BetLineInput, settings: RulesSettings): Result<BetLine, readonly LineErrorCode[]> {
  const errors: LineErrorCode[] = [];
  const { numbers } = input;

  if (numbers.length !== NUMBERS_PER_BET[input.betType] || !numbers.every((n) => isNumberInRange(n, settings))) {
    errors.push('INVALID_NUMBER');
  } else if (new Set(numbers).size !== numbers.length) {
    errors.push('DUPLICATE_NUMBERS');
  }
  if (!isPositiveWholePesos(input.stake)) {
    errors.push('INVALID_STAKE');
  }
  if (errors.length > 0) return err(errors);

  const sorted = [...numbers].sort((a, b) => a - b);
  const stake = input.stake;
  switch (input.betType) {
    case 'SINGLE':
      return ok({ betType: 'SINGLE', numbers: [sorted[0]!], stake });
    case 'PAIR':
      return ok({ betType: 'PAIR', numbers: [sorted[0]!, sorted[1]!], stake });
    case 'TRIPLE':
      return ok({ betType: 'TRIPLE', numbers: [sorted[0]!, sorted[1]!, sorted[2]!], stake });
  }
}

/** Validates a whole ticket. Any invalid line rejects the ticket, listing every failing line. */
export function validateTicket(
  inputs: readonly BetLineInput[],
  settings: RulesSettings,
): Result<readonly BetLine[], TicketValidationError> {
  if (inputs.length === 0) return err({ code: 'EMPTY_TICKET' });
  if (inputs.length > settings.maxLinesPerTicket) return err({ code: 'TOO_MANY_LINES', max: settings.maxLinesPerTicket });

  const lines: BetLine[] = [];
  const lineErrors: LineError[] = [];
  inputs.forEach((input, lineIndex) => {
    const result = validateLine(input, settings);
    if (result.ok) lines.push(result.value);
    else for (const code of result.error) lineErrors.push({ lineIndex, code });
  });

  return lineErrors.length > 0 ? err({ code: 'INVALID_LINES', lines: lineErrors }) : ok(lines);
}

/** Display format for a bet number: at least two digits ("01", "45", "100"). See Q5. */
export function formatBetNumber(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatBetNumbers(numbers: readonly number[]): string {
  return numbers.map(formatBetNumber).join('-');
}
