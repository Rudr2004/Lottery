import { describe, expect, it } from 'vitest';
import { canCancel, commissionFor, SELLER_CANCEL_WINDOW_MS, type CancelCheck } from '../src/cancellation';

const MIN = 60_000;
const base: CancelCheck = {
  actor: 'SELLER',
  inScope: true,
  soldAt: 1_000 * MIN,
  now: 1_005 * MIN,
  paid: false,
  cancelled: false,
  draw: { status: 'OPEN', schedule: { openAt: 900 * MIN, cutoffAt: 1_100 * MIN, drawAt: 1_110 * MIN }, closed: false },
};

describe('canCancel (C-10)', () => {
  it('a seller cancels their own ticket within the window while the draw sells', () => {
    expect(canCancel(base)).toEqual({ ok: true, value: undefined });
    expect(canCancel({ ...base, now: base.soldAt + SELLER_CANCEL_WINDOW_MS })).toEqual({ ok: true, value: undefined });
  });

  it('after the window only a manager (their team) or an admin can cancel', () => {
    const late = { ...base, now: base.soldAt + SELLER_CANCEL_WINDOW_MS + 1 };
    expect(canCancel(late)).toEqual({ ok: false, error: 'CANCEL_WINDOW_PASSED' });
    expect(canCancel({ ...late, actor: 'MANAGER' })).toEqual({ ok: true, value: undefined });
    expect(canCancel({ ...late, actor: 'MANAGER', inScope: false })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(canCancel({ ...late, actor: 'ADMIN', inScope: false })).toEqual({ ok: true, value: undefined });
  });

  it('nobody cancels another seller’s ticket, a paid or cancelled one, or once the draw stops selling', () => {
    expect(canCancel({ ...base, inScope: false })).toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(canCancel({ ...base, cancelled: true })).toEqual({ ok: false, error: 'ALREADY_CANCELLED' });
    expect(canCancel({ ...base, actor: 'ADMIN', paid: true })).toEqual({ ok: false, error: 'ALREADY_PAID' });
    expect(canCancel({ ...base, actor: 'ADMIN', now: base.draw.schedule.cutoffAt })).toEqual({ ok: false, error: 'CUTOFF_PASSED' });
    expect(canCancel({ ...base, actor: 'ADMIN', draw: { ...base.draw, closed: true } })).toEqual({ ok: false, error: 'CUTOFF_PASSED' });
    expect(canCancel({ ...base, actor: 'ADMIN', draw: { ...base.draw, status: 'CLOSED' } })).toEqual({ ok: false, error: 'DRAW_NOT_OPEN' });
  });
});

describe('commissionFor', () => {
  it('stake × rate in basis points, rounded down to the centavo', () => {
    expect(commissionFor(10_000n, 1_000)).toBe(1_000n); // 10 % of RD$100
    expect(commissionFor(1_500n, 750)).toBe(112n); // 7.5 % of RD$15 = 112.5 centavos → 112
    expect(commissionFor(1_500n, 0)).toBe(0n);
    expect(commissionFor(1_500n, 10_000)).toBe(1_500n);
  });

  it('refuses a rate outside 0–100 %', () => {
    expect(() => commissionFor(100n, -1)).toThrow(RangeError);
    expect(() => commissionFor(100n, 10_001)).toThrow(RangeError);
    expect(() => commissionFor(100n, 1.5)).toThrow(RangeError);
  });
});
