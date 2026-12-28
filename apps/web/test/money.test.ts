import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { centavos, centavosToPesosInput, formatMoney, pesosInputToCentavos, signedCentavos, sumMoney } from '../src/lib/money';

describe('formatMoney (from API centavo strings, BigInt only)', () => {
  it.each([
    ['0', 'RD$0'],
    ['200', 'RD$2'],
    ['2000', 'RD$20'],
    ['130000', 'RD$1,300'],
    ['130050', 'RD$1,300.50'],
    ['5', 'RD$0.05'],
    ['-2000', '-RD$20'],
  ])('%s → %s', (input, expected) => {
    expect(formatMoney(input)).toBe(expected);
  });

  it('stays exact far beyond Number.MAX_SAFE_INTEGER (no Number conversion)', () => {
    // 9007199254740993 pesos: a Number would round this to ...992.
    expect(formatMoney('900719925474099300')).toBe('RD$9,007,199,254,740,993');
  });

  it('accepts bigint', () => {
    expect(formatMoney(150000n)).toBe('RD$1,500');
  });

  it('refuses anything that is not a centavo string', () => {
    expect(() => centavos('1.5')).toThrow();
    expect(() => centavos('1e3')).toThrow();
    expect(() => centavos('')).toThrow();
  });

  it('round-trips any whole-peso amount through the input helpers', async () => {
    await fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: 10n ** 15n }), (pesos) => {
        const c = pesosInputToCentavos(pesos.toString());
        expect(c).toBe((pesos * 100n).toString());
        expect(centavosToPesosInput(c!)).toBe(pesos.toString());
        expect(formatMoney(c!).replace(/[RD$,]/g, '')).toBe(pesos.toString());
      }),
    );
  });
});

describe('pesosInputToCentavos (what a person types)', () => {
  it.each([
    ['5', '500'],
    [' 20 ', '2000'],
    ['1,000', '100000'],
    ['RD$18', '1800'],
  ])('%s → %s', (input, expected) => {
    expect(pesosInputToCentavos(input)).toBe(expected);
  });

  it.each(['', '0', '-5', '2.50', 'abc', '1e2'])('rejects %j (whole pesos ≥ RD$1 only)', (input) => {
    expect(pesosInputToCentavos(input)).toBeNull();
  });
});

describe('sumMoney', () => {
  it('adds centavo strings exactly', () => {
    expect(sumMoney(['1800', '200', 500n])).toBe(2500n);
    expect(sumMoney([])).toBe(0n);
  });
});

describe('signedCentavos (a net can be negative)', () => {
  it('parses a leading minus and still refuses anything that is not digits', () => {
    expect(signedCentavos('-120700')).toBe(-120700n);
    expect(signedCentavos('500')).toBe(500n);
    expect(() => signedCentavos('--5')).toThrow();
    expect(() => signedCentavos('-1.5')).toThrow();
  });
});
