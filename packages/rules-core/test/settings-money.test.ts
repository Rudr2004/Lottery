import { describe, expect, it } from 'vitest';
import { isPositiveWholePesos, pesosToCentavos, sumCentavos } from '../src/money';
import { DEFAULT_SETTINGS, assertValidSettings } from '../src/settings';

describe('settings', () => {
  it('defaults match the brief', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      numberMin: 1,
      numberMax: 99,
      allowRepeatedResults: true,
      singleRepeatMode: 'each',
      triple2of3Enabled: true,
      allowLimitDecreaseWhileOpen: true,
      maxLinesPerTicket: 100,
    });
    expect(Object.isFrozen(DEFAULT_SETTINGS)).toBe(true);
    expect(() => assertValidSettings(DEFAULT_SETTINGS)).not.toThrow();
  });

  it('rejects inconsistent settings', () => {
    expect(() => assertValidSettings({ ...DEFAULT_SETTINGS, numberMin: 5, numberMax: 6 })).toThrow(/at least 3/);
    expect(() => assertValidSettings({ ...DEFAULT_SETTINGS, numberMin: -1 })).toThrow();
    expect(() => assertValidSettings({ ...DEFAULT_SETTINGS, maxLinesPerTicket: 0 })).toThrow();
    expect(() => assertValidSettings({ ...DEFAULT_SETTINGS, singleRepeatMode: 'sum' as never })).toThrow();
    expect(() => assertValidSettings({ ...DEFAULT_SETTINGS, numberMin: 0, numberMax: 99 })).not.toThrow();
  });
});

describe('money (M-1, M-2)', () => {
  it('converts whole pesos to integer centavos', () => {
    expect(pesosToCentavos(18)).toBe(1800n);
    expect(pesosToCentavos(0)).toBe(0n);
    expect(() => pesosToCentavos(1.5)).toThrow(RangeError);
    expect(() => pesosToCentavos(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
  });

  it('recognises positive whole peso amounts', () => {
    expect(isPositiveWholePesos(100n)).toBe(true);
    expect(isPositiveWholePesos(99n)).toBe(false);
    expect(isPositiveWholePesos(150n)).toBe(false);
    expect(isPositiveWholePesos(0n)).toBe(false);
  });

  it('sums exactly, beyond the range of floating point integers', () => {
    expect(sumCentavos([2n ** 60n, 1n])).toBe(2n ** 60n + 1n);
  });
});
