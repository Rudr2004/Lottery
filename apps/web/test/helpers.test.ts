import { describe, expect, it } from 'vitest';
import { ballTone, digitsFor, limitNumbersInput, parseNumbers } from '../src/lib/numbers';
import { match, parseHash } from '../src/lib/router';
import { formatCountdown, fromLocalInput, localDate, toLocalInput } from '../src/lib/time';

describe('time (stored UTC, shown and typed in Santo Domingo, UTC−4)', () => {
  it('datetime-local input ⇄ instant', () => {
    expect(fromLocalInput('2026-12-29T08:00')).toBe('2026-12-29T08:00:00-04:00');
    expect(toLocalInput('2026-12-29T12:00:00.000Z')).toBe('2026-12-29T08:00');
    expect(fromLocalInput('29/12/2026')).toBeNull();
  });

  it('local date crosses midnight four hours after UTC', () => {
    expect(localDate(new Date('2026-12-30T03:59:00Z'))).toBe('2026-12-29');
    expect(localDate(new Date('2026-12-30T04:00:00Z'))).toBe('2026-12-30');
  });

  it('countdown', () => {
    expect(formatCountdown(249_000)).toBe('4:09');
    expect(formatCountdown(3_909_000)).toBe('1:05:09');
    expect(formatCountdown(-5)).toBe('0:00');
  });
});

describe('router', () => {
  it('matches patterns with params and reads the query', () => {
    const route = parseHash('#/admin/draws/abc-1/limits?date=2026-12-29');
    expect(match('/admin/draws/:id/limits', route)).toEqual({ id: 'abc-1' });
    expect(match('/admin/draws/:id', route)).toBeNull();
    expect(route.query.get('date')).toBe('2026-12-29');
    expect(parseHash('').path).toBe('/');
  });
});

describe('parseNumbers (fast keyboard entry)', () => {
  it.each([
    ['7', [7]],
    ['5-9', [5, 9]],
    ['1 5 9', [1, 5, 9]],
    ['01,100', [1, 100]],
  ])('%j → %j', (input, expected) => {
    expect(parseNumbers(input)).toEqual(expected);
  });

  it.each(['', 'a', '1000', '5x'])('rejects %j', (input) => {
    expect(parseNumbers(input)).toBeNull();
  });
});

describe('limitNumbersInput (at most 3 numbers of 2 digits while typing)', () => {
  it.each([
    ['7', '7'],
    ['12 34', '12 34'],
    ['7-12-34', '7 12 34'],
    ['5,,9', '5 9'],
    ['  7', '7'],
    ['123', '12 3'],
    ['274512', '27 45 12'],
    ['27 45 12 9', '27 45 12'],
    ['27451299', '27 45 12'],
    ['1 2 3 ', '1 2 3'],
    ['1 2 34', '1 2 34'],
    ['1 2 345', '1 2 34'],
    ['a1b2', '12'],
    ['', ''],
  ])('%j → %j', (input, expected) => {
    expect(limitNumbersInput(input, 3, 2)).toBe(expected);
  });

  it('keeps a trailing separator so the next number can be typed', () => {
    expect(limitNumbersInput('27 ', 3, 2)).toBe('27 ');
  });

  it('never yields more than 3 numbers or a number above 2 digits', () => {
    for (const text of ['9'.repeat(40), '1 '.repeat(20), '123-456-789-0']) {
      const parts = limitNumbersInput(text, 3, 2).trim().split(' ');
      expect(parts.length).toBeLessThanOrEqual(3);
      expect(parts.every((p) => p.length <= 2)).toBe(true);
    }
  });

  it('digits for the default range 1–99', () => {
    expect(digitsFor(99)).toBe(2);
    expect(digitsFor(100)).toBe(3);
  });
});

describe('ballTone (ball colour by range of 20)', () => {
  it('maps each range of 20 to one tone, 81–99 to the last', () => {
    expect([1, 20, 21, 40, 41, 60, 61, 80, 81, 99].map(ballTone)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });
  it('stays within 0–4 outside the playable range', () => {
    expect([0, 100, 150].map(ballTone)).toEqual([0, 4, 4]);
  });
});
