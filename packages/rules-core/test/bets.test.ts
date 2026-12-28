import { describe, expect, it } from 'vitest';
import { formatBetNumber, formatBetNumbers, validatePayoutTable, validateTicket, type BetLineInput, type PayoutTable } from '../src/bets';
import { DEFAULT_SETTINGS } from '../src/settings';
import { SEED_PAYOUTS, pesos } from './support/fixtures';

const S = DEFAULT_SETTINGS;
const line = (betType: BetLineInput['betType'], numbers: number[], stake = pesos(1)): BetLineInput => ({ betType, numbers, stake });

describe('validateTicket (B-1..B-5, M-2)', () => {
  it('accepts a multi-line ticket and sorts pair/triple numbers ascending', () => {
    const result = validateTicket([line('SINGLE', [1]), line('PAIR', [45, 27]), line('TRIPLE', [99, 3, 50])], S);
    expect(result).toEqual({
      ok: true,
      value: [
        { betType: 'SINGLE', numbers: [1], stake: pesos(1) },
        { betType: 'PAIR', numbers: [27, 45], stake: pesos(1) },
        { betType: 'TRIPLE', numbers: [3, 50, 99], stake: pesos(1) },
      ],
    });
  });

  it('accepts the edge numbers 1 and 99 and refuses 0 and 100 (default range 1–99)', () => {
    expect(validateTicket([line('PAIR', [1, 99])], S).ok).toBe(true);
    expect(validateTicket([line('SINGLE', [100])], S).ok).toBe(false);
    expect(validateTicket([line('SINGLE', [0])], S).ok).toBe(false);
    expect(validateTicket([line('PAIR', [1, 100])], { ...S, numberMax: 100 }).ok).toBe(true);
  });

  it.each([
    ['below range', line('SINGLE', [0])],
    ['above range', line('SINGLE', [101])],
    ['not an integer', line('SINGLE', [1.5])],
    ['NaN', line('SINGLE', [Number.NaN])],
    ['too few numbers', line('PAIR', [1])],
    ['too many numbers', line('SINGLE', [1, 2])],
    ['triple with two numbers', line('TRIPLE', [1, 2])],
  ])('rejects %s with INVALID_NUMBER', (_name, input) => {
    expect(validateTicket([input], S)).toEqual({ ok: false, error: { code: 'INVALID_LINES', lines: [{ lineIndex: 0, code: 'INVALID_NUMBER' }] } });
  });

  it('rejects repeated numbers in pairs and triples with DUPLICATE_NUMBERS', () => {
    expect(validateTicket([line('PAIR', [7, 7]), line('TRIPLE', [1, 2, 1])], S)).toEqual({
      ok: false,
      error: {
        code: 'INVALID_LINES',
        lines: [
          { lineIndex: 0, code: 'DUPLICATE_NUMBERS' },
          { lineIndex: 1, code: 'DUPLICATE_NUMBERS' },
        ],
      },
    });
  });

  it.each([
    ['zero', 0n],
    ['negative', -100n],
    ['less than RD$1', 99n],
    ['a fraction of a peso', 150n],
  ])('rejects a stake that is %s with INVALID_STAKE', (_name, stake) => {
    expect(validateTicket([line('SINGLE', [1], stake)], S)).toEqual({ ok: false, error: { code: 'INVALID_LINES', lines: [{ lineIndex: 0, code: 'INVALID_STAKE' }] } });
  });

  it('accepts a stake of exactly RD$1', () => {
    expect(validateTicket([line('SINGLE', [1], 100n)], S).ok).toBe(true);
  });

  it('reports every failing line (and both problems on one line); one bad line rejects the ticket', () => {
    const result = validateTicket([line('SINGLE', [5]), line('PAIR', [0, 3], 50n), line('SINGLE', [9], 0n)], S);
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'INVALID_LINES',
        lines: [
          { lineIndex: 1, code: 'INVALID_NUMBER' },
          { lineIndex: 1, code: 'INVALID_STAKE' },
          { lineIndex: 2, code: 'INVALID_STAKE' },
        ],
      },
    });
  });

  it('rejects an empty ticket and a ticket over the line cap', () => {
    expect(validateTicket([], S)).toEqual({ ok: false, error: { code: 'EMPTY_TICKET' } });
    const lines = Array.from({ length: 4 }, () => line('SINGLE', [1]));
    expect(validateTicket(lines, { ...S, maxLinesPerTicket: 3 })).toEqual({ ok: false, error: { code: 'TOO_MANY_LINES', max: 3 } });
    expect(validateTicket(lines.slice(0, 3), { ...S, maxLinesPerTicket: 3 }).ok).toBe(true);
  });

  it('follows the number range setting (0–99)', () => {
    const zeroTo99 = { ...S, numberMin: 0, numberMax: 99 };
    expect(validateTicket([line('SINGLE', [0])], zeroTo99).ok).toBe(true);
    expect(validateTicket([line('SINGLE', [100])], zeroTo99).ok).toBe(false);
  });
});

describe('validatePayoutTable (P-6)', () => {
  it('accepts the seed payouts', () => {
    expect(validatePayoutTable(SEED_PAYOUTS).ok).toBe(true);
  });

  it('rejects a zero or negative payout', () => {
    expect(validatePayoutTable({ ...SEED_PAYOUTS, single: { ...SEED_PAYOUTS.single, third: 0n } })).toEqual({ ok: false, error: 'INVALID_PAYOUT' });
    expect(validatePayoutTable({ ...SEED_PAYOUTS, pair: { ...SEED_PAYOUTS.pair, firstThird: -1n } })).toEqual({ ok: false, error: 'INVALID_PAYOUT' });
  });

  it('allows 2-of-3 = 0 only when it is switched off', () => {
    const zero = (enabled: boolean): PayoutTable => ({ ...SEED_PAYOUTS, triple: { all: 20000n, twoOfThree: 0n, twoOfThreeEnabled: enabled } });
    expect(validatePayoutTable(zero(true)).ok).toBe(false);
    expect(validatePayoutTable(zero(false)).ok).toBe(true);
  });
});

describe('number formatting (Q5)', () => {
  it('pads to two digits', () => {
    expect(formatBetNumber(1)).toBe('01');
    expect(formatBetNumber(45)).toBe('45');
    expect(formatBetNumber(100)).toBe('100');
    expect(formatBetNumbers([7, 45])).toBe('07-45');
  });
});
