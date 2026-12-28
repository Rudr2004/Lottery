import { ERROR_CODES, type ErrorCode } from '@lottery/rules-core';
import { describe, expect, it } from 'vitest';
import { ApiFailure, NETWORK_FAILURE } from '../src/api/client';
import i18n from '../src/i18n';
import { describeError } from '../src/lib/errors';

const es = i18n.getFixedT('es');
const en = i18n.getFixedT('en');

/** Details the API sends with each code (shapes from apps/api); codes without details get none. */
const DETAILS: Partial<Record<ErrorCode, Record<string, unknown>>> = {
  LIMIT_EXCEEDED: { lines: [{ lineIndex: 1, keyId: 'SINGLE:007', available: '200' }] },
  DRAW_LIMIT_EXCEEDED: { available: '150000' },
  LIMIT_BELOW_CONSUMED: { consumed: '2000' },
  ALREADY_PAID: { paidAt: '2026-12-29T16:05:00.000Z', paidBy: { id: 'x', displayName: 'Ana Pérez' } },
  TOO_MANY_LINES: { max: 50 },
  AUTH_RATE_LIMITED: { retryAfterSeconds: 42 },
  RATE_LIMITED: { retryAfterSeconds: 42 },
};

describe('J2: limit rejection reads "available RD$2" on the failing line, never a code', () => {
  const failure = new ApiFailure(409, { code: 'LIMIT_EXCEEDED', lines: [{ lineIndex: 1, keyId: 'SINGLE:007', available: '200' }] });

  it('Spanish', () => {
    const text = describeError(es, failure, 'es');
    expect(text.lines.get(1)).toBe('Límite alcanzado. Disponible: RD$2');
    expect(text.lines.has(0)).toBe(false);
    expect(text.message).not.toContain('LIMIT_EXCEEDED');
  });

  it('English', () => {
    const text = describeError(en, failure, 'en');
    expect(text.lines.get(1)).toBe('Limit reached. Available: RD$2');
    expect(text.message).not.toContain('LIMIT_EXCEEDED');
  });

  it('adds the draw total when that is short too', () => {
    const both = new ApiFailure(409, { code: 'LIMIT_EXCEEDED', lines: [{ lineIndex: 0, keyId: 'SINGLE:007', available: '0' }], drawAvailable: '500' });
    expect(describeError(en, both, 'en').message).toContain('Available: RD$5');
  });
});

describe('every rule message the API returns is shown in the user\'s language', () => {
  for (const [language, t] of [['es', es], ['en', en]] as const) {
    it.each([...ERROR_CODES])(`${language}: %s`, (code) => {
      const text = describeError(t, new ApiFailure(400, { code, ...(DETAILS[code] ?? {}) }), language);
      const all = [text.message, ...text.lines.values()].join(' ');
      expect(all).not.toContain(code);
      expect(all).not.toMatch(/\{\{|errors\./);
      expect(all.trim().length).toBeGreaterThan(5);
    });
  }

  it('ALREADY_PAID names who paid and when (Santo Domingo time)', () => {
    const failure = new ApiFailure(409, { code: 'ALREADY_PAID', ...DETAILS.ALREADY_PAID });
    const text = describeError(en, failure, 'en').message;
    expect(text).toContain('Ana Pérez');
    expect(text).toContain('12:05'); // 16:05 UTC = 12:05 in Santo Domingo
  });

  it('invalid lines are marked per line with their own reason', () => {
    const failure = new ApiFailure(400, { code: 'INVALID_NUMBER', lines: [{ lineIndex: 2, code: 'INVALID_NUMBER' }, { lineIndex: 0, code: 'INVALID_STAKE' }] });
    const text = describeError(es, failure, 'es');
    expect(text.lines.get(2)).toBe('Número no válido o fuera de rango.');
    expect(text.lines.get(0)).toContain('RD$1');
    expect(text.message).toBe('Corrija las jugadas marcadas.');
  });

  it('network failures and unexpected errors have their own sentence', () => {
    expect(describeError(es, new ApiFailure(NETWORK_FAILURE, { code: 'INTERNAL_ERROR' }), 'es').message).toContain('servidor');
    expect(describeError(en, new Error('boom'), 'en').message).toBe('An unexpected error occurred. Please try again.');
  });
});
