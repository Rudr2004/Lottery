import type { DrawStatus, Instant } from './lifecycle';
import type { Centavos } from './money';
import { err, ok, type Result } from './result';

export interface PaymentRecord {
  readonly paidBy: string;
  readonly paidAt: Instant;
}

export interface PayableTicket {
  readonly drawStatus: DrawStatus;
  /** The ticket's total prize (meaningful once results are entered). */
  readonly prize: Centavos;
  readonly payment: PaymentRecord | null;
}

export type PaymentError =
  | { readonly code: 'RESULTS_NOT_ENTERED' }
  | { readonly code: 'ALREADY_PAID'; readonly paidBy: string; readonly paidAt: Instant }
  | { readonly code: 'NOT_A_WINNER' };

/**
 * A ticket can be paid only once results are entered, if its prize is greater than 0, and if it
 * has not been paid. (The database repeats this check with `UPDATE … WHERE paid_at IS NULL AND
 * prize > 0`, so a race between two payers still pays at most once.)
 */
export function canPay(ticket: PayableTicket): Result<void, PaymentError> {
  if (ticket.drawStatus !== 'RESULTS_ENTERED') return err({ code: 'RESULTS_NOT_ENTERED' });
  if (ticket.payment) return err({ code: 'ALREADY_PAID', ...ticket.payment });
  if (ticket.prize <= 0n) return err({ code: 'NOT_A_WINNER' });
  return ok(undefined);
}
