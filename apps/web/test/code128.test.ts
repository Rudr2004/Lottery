import { BitArray, Code128Reader } from '@zxing/library';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { code128BBars, code128BModules, code128BSymbols, PATTERNS, QUIET_ZONE, STOP } from '../src/lib/code128';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Decodes our modules with ZXing's Code 128 reader (an independent implementation; test only). */
function decode(text: string): string {
  const modules = code128BModules(text);
  const row = new BitArray(modules.length + 2 * QUIET_ZONE);
  modules.forEach((isBar, i) => {
    if (isBar) row.set(QUIET_ZONE + i);
  });
  return new Code128Reader().decodeRow(0, row, new Map()).getText();
}

describe('Code 128 patterns', () => {
  it('every symbol is 11 modules (stop 13), bars even and spaces odd, all distinct', () => {
    expect(PATTERNS).toHaveLength(107);
    PATTERNS.forEach((pattern, value) => {
      const widths = [...pattern].map(Number);
      expect(widths.reduce((a, b) => a + b, 0), `symbol ${value}`).toBe(value === STOP ? 13 : 11);
      const bars = widths.filter((_, i) => i % 2 === 0).reduce((a, b) => a + b, 0);
      if (value !== STOP) expect(bars % 2, `symbol ${value} bar modules`).toBe(0);
    });
    expect(new Set(PATTERNS).size).toBe(107);
  });

  it('a 10-character ticket code: start, 10 symbols, check, stop = 145 modules, 165 with quiet zones', () => {
    expect(code128BSymbols('3Q38F6V501')).toHaveLength(13);
    expect(code128BModules('3Q38F6V501')).toHaveLength(145);
    expect(code128BBars('3Q38F6V501').width).toBe(165);
  });

  it('refuses characters outside subset B', () => {
    expect(() => code128BSymbols('')).toThrow();
    expect(() => code128BSymbols('ñ')).toThrow();
  });
});

describe('Code 128: an independent decoder reads back every ticket code (scannable)', () => {
  it('fixed examples', () => {
    for (const code of ['3Q38F6V501', 'R417XN53V7', '0000000000', 'ZZZZZZZZZZ']) expect(decode(code)).toBe(code);
  });

  it('any Crockford code', async () => {
    await fc.assert(
      fc.property(fc.array(fc.constantFrom(...CROCKFORD), { minLength: 10, maxLength: 10 }), (chars) => {
        const code = chars.join('');
        expect(decode(code)).toBe(code);
      }),
    );
  });
});
