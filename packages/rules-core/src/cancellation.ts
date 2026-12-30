import type { DrawSchedule, DrawStatus, Instant } from './lifecycle';
import type { Centavos } from './money';
import { err, ok, type Result } from './result';

/**
 * C-10 (client, 2026-12-30): a seller may cancel their own ticket within this time after the sale
 * ("about 10 minutes"). Their manager and an admin may cancel it until the draw stops selling.
 */
export const SELLER_CANCEL_WINDOW_MS = 10 * 60_000;

export type CancelActor = 'SELLER' | 'MANAGER' | 'ADMIN';

export interface CancelCheck {
  readonly actor: CancelActor;
  /** Seller: the ticket is theirs. Manager: the ticket's seller is in their team. Ignored for an admin. */
  readonly inScope: boolean;
  readonly soldAt: Instant;
  readonly now: Instant;
  readonly paid: boolean;
  readonly cancelled: boolean;
  readonly draw: { readonly status: DrawStatus; readonly schedule: DrawSchedule; readonly closed: boolean };
}

export type CancelError = 'FORBIDDEN' | 'ALREADY_CANCELLED' | 'ALREADY_PAID' | 'CUTOFF_PASSED' | 'DRAW_NOT_OPEN' | 'CANCEL_WINDOW_PASSED';

/**
 * C-10: may this ticket be cancelled now? Only while its draw is still selling (OPEN, before the
 * cut-off and any early close), never once paid or already cancelled; a seller only their own
 * ticket within SELLER_CANCEL_WINDOW_MS of the sale, a manager only their team's tickets.
 */
export function canCancel(check: CancelCheck, windowMs: number = SELLER_CANCEL_WINDOW_MS): Result<void, CancelError> {
  if (check.actor !== 'ADMIN' && !check.inScope) return err('FORBIDDEN');
  if (check.cancelled) return err('ALREADY_CANCELLED');
  if (check.paid) return err('ALREADY_PAID');
  if (check.now >= check.draw.schedule.cutoffAt || check.draw.closed) return err('CUTOFF_PASSED');
  if (check.draw.status !== 'OPEN') return err('DRAW_NOT_OPEN');
  if (check.actor === 'SELLER' && check.now - check.soldAt > windowMs) return err('CANCEL_WINDOW_PASSED');
  return ok(undefined);
}

/** Highest commission rate in basis points: 100 %. */
export const MAX_COMMISSION_BP = 10_000;

/**
 * A seller's commission on a sale: stake × rate, the rate in basis points (1000 = 10 %), rounded
 * down to the centavo so the house never pays a fraction more than the rate.
 */
export function commissionFor(stake: Centavos, rateBp: number): Centavos {
  if (!Number.isSafeInteger(rateBp) || rateBp < 0 || rateBp > MAX_COMMISSION_BP) throw new RangeError('commission rate must be 0 to 10000 basis points');
  return (stake * BigInt(rateBp)) / BigInt(MAX_COMMISSION_BP);
}
