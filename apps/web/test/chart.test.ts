import { describe, expect, it } from 'vitest';
import { niceScale, percentOf, tickLabel } from '../src/lib/chart';

const pesos = (n: number) => BigInt(n) * 100n;

describe('niceScale (report chart axis, bigint centavos)', () => {
  it('ends on a whole 1-2-5 step at or above the largest amount, in at most five steps', () => {
    expect(niceScale(pesos(17))).toEqual({ max: pesos(20), steps: 4 });
    expect(niceScale(pesos(45_600))).toEqual({ max: pesos(60_000), steps: 3 });
    expect(niceScale(pesos(60_000))).toEqual({ max: pesos(60_000), steps: 3 });
    expect(niceScale(pesos(1))).toEqual({ max: pesos(1), steps: 1 });
  });
  it('gives an empty chart a small axis', () => {
    expect(niceScale(0n)).toEqual({ max: pesos(10), steps: 2 });
  });
});

describe('tickLabel', () => {
  it('writes amounts in full under RD$10,000 and compact above', () => {
    expect(tickLabel(pesos(5_000))).toBe('RD$5,000');
    expect(tickLabel(pesos(20_000))).toBe('RD$20K');
    expect(tickLabel(pesos(12_500))).toBe('RD$12.5K');
    expect(tickLabel(pesos(1_500_000))).toBe('RD$1.5M');
  });
});

describe('percentOf', () => {
  it('is a two-decimal CSS percentage from integer basis points', () => {
    expect(percentOf(pesos(17), pesos(50_000))).toBe('0.03%');
    expect(percentOf(pesos(1), pesos(3))).toBe('33.33%');
    expect(percentOf(pesos(5), pesos(5))).toBe('100.00%');
    expect(percentOf(0n, pesos(5))).toBe('0%');
  });
});
