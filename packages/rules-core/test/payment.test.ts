import { describe, expect, it } from 'vitest';
import { canPay } from '../src/payment';
import { pesos } from './support/fixtures';

const paidAt = Date.UTC(2026, 11, 29, 18, 0);

describe('canPay (Y-2, I-5)', () => {
  it('allows paying an unpaid winning ticket once results are entered', () => {
    expect(canPay({ drawStatus: 'RESULTS_ENTERED', prize: pesos(60), payment: null }).ok).toBe(true);
  });

  it('rejects a second payment, saying who paid and when', () => {
    expect(canPay({ drawStatus: 'RESULTS_ENTERED', prize: pesos(60), payment: { paidBy: 'seller-b', paidAt } })).toEqual({
      ok: false,
      error: { code: 'ALREADY_PAID', paidBy: 'seller-b', paidAt },
    });
  });

  it('rejects a losing ticket', () => {
    expect(canPay({ drawStatus: 'RESULTS_ENTERED', prize: 0n, payment: null })).toEqual({ ok: false, error: { code: 'NOT_A_WINNER' } });
  });

  it('rejects any ticket before results are entered', () => {
    for (const drawStatus of ['DRAFT', 'OPEN', 'CLOSED'] as const) {
      expect(canPay({ drawStatus, prize: pesos(60), payment: null })).toEqual({ ok: false, error: { code: 'RESULTS_NOT_ENTERED' } });
    }
  });
});
