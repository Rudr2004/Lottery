import { err, ok, type Result } from './result';

export const DRAW_STATUSES = ['DRAFT', 'OPEN', 'CLOSED', 'RESULTS_ENTERED'] as const;
export type DrawStatus = (typeof DRAW_STATUSES)[number];

/** Position of a status in the lifecycle. Status only ever moves to a higher rank (invariant 6). */
export function statusRank(status: DrawStatus): number {
  return DRAW_STATUSES.indexOf(status);
}

/** An instant in time: milliseconds since the Unix epoch (UTC). rules-core never reads a clock. */
export type Instant = number;

export interface DrawSchedule {
  readonly openAt: Instant;
  readonly cutoffAt: Instant;
  readonly drawAt: Instant;
}

/** A schedule is valid when open_at < cutoff_at ≤ draw_at. */
export function validateSchedule(schedule: DrawSchedule): Result<DrawSchedule, 'INVALID_SCHEDULE'> {
  const { openAt, cutoffAt, drawAt } = schedule;
  const integers = [openAt, cutoffAt, drawAt].every((t) => Number.isSafeInteger(t));
  return integers && openAt < cutoffAt && cutoffAt <= drawAt ? ok(schedule) : err('INVALID_SCHEDULE');
}

/**
 * Draw settings (schedule, payouts, default limits) can be edited as a whole only in DRAFT. After
 * opening, payouts are locked; the schedule follows `canEditSchedule`. (Limits follow
 * `checkLimitChange`.)
 */
export function canEditDrawConfig(status: DrawStatus): Result<void, 'PAYOUTS_LOCKED'> {
  return status === 'DRAFT' ? ok(undefined) : err('PAYOUTS_LOCKED');
}

/**
 * D-9: only a DRAFT draw can be deleted. A draft has never been on sale, so it has no tickets,
 * results or payments; from opening on, a draw stays on record.
 */
export function canDeleteDraw(status: DrawStatus): Result<void, 'DRAW_NOT_DELETABLE'> {
  return status === 'DRAFT' ? ok(undefined) : err('DRAW_NOT_DELETABLE');
}

/**
 * D-8: can the schedule change to `next` now? In DRAFT, whenever it is valid. An OPEN draw keeps
 * its times editable until its opening time arrives: before then nothing can have been sold
 * (D-3), so no ticket shows the old times. The new schedule must be valid and its cut-off still
 * in the future. Once sales have started (now ≥ open_at), and in any later status, the schedule
 * is locked. `now` must be the database clock.
 */
export function canEditSchedule(
  draw: { readonly status: DrawStatus; readonly schedule: DrawSchedule },
  next: DrawSchedule,
  now: Instant,
): Result<void, 'SCHEDULE_LOCKED' | 'INVALID_SCHEDULE' | 'CUTOFF_PASSED'> {
  if (draw.status !== 'DRAFT' && (draw.status !== 'OPEN' || now >= draw.schedule.openAt)) return err('SCHEDULE_LOCKED');
  if (!validateSchedule(next).ok) return err('INVALID_SCHEDULE');
  if (draw.status === 'OPEN' && next.cutoffAt <= now) return err('CUTOFF_PASSED');
  return ok(undefined);
}

/**
 * Can a ticket be sold now? Only if the draw is OPEN and open_at ≤ now < cutoff_at.
 * `now` must be the database clock. A sale exactly at the cut-off is rejected.
 */
export function canSell(
  draw: { readonly status: DrawStatus; readonly schedule: DrawSchedule },
  now: Instant,
): Result<void, 'DRAW_NOT_OPEN' | 'CUTOFF_PASSED'> {
  const { openAt, cutoffAt } = draw.schedule;
  if (now >= cutoffAt) return err('CUTOFF_PASSED');
  if (draw.status !== 'OPEN' || now < openAt) return err('DRAW_NOT_OPEN');
  return ok(undefined);
}

export type DrawEvent =
  /** Admin opens the draw. */
  | 'OPEN'
  /** Admin closes the draw (early, or after the cut-off). */
  | 'CLOSE'
  /** Admin enters the results for the first time. */
  | 'ENTER_RESULTS'
  /** Admin corrects results already entered. */
  | 'CORRECT_RESULTS';

export interface DrawTransitionContext {
  readonly status: DrawStatus;
  readonly schedule: DrawSchedule;
  /** The database clock. */
  readonly now: Instant;
  /** Has any ticket in this draw been paid? */
  readonly anyTicketPaid: boolean;
}

export interface DrawTransition {
  /** The status after the event. */
  readonly status: DrawStatus;
  /**
   * Every status passed through, in order, excluding the starting one. Entering results on an OPEN
   * draw whose cut-off has passed gives [CLOSED, RESULTS_ENTERED] (Q8). A correction gives [].
   */
  readonly path: readonly DrawStatus[];
}

export type DrawTransitionError = 'INVALID_STATE_TRANSITION' | 'CUTOFF_PASSED' | 'RESULTS_NOT_ALLOWED_YET' | 'RESULTS_LOCKED_PAID';

function enterResults(status: DrawStatus, cutoffPassed: boolean): Result<DrawTransition, DrawTransitionError> {
  switch (status) {
    case 'DRAFT':
      return err('RESULTS_NOT_ALLOWED_YET');
    case 'OPEN':
      return cutoffPassed ? ok({ status: 'RESULTS_ENTERED', path: ['CLOSED', 'RESULTS_ENTERED'] }) : err('RESULTS_NOT_ALLOWED_YET');
    case 'CLOSED':
      return ok({ status: 'RESULTS_ENTERED', path: ['RESULTS_ENTERED'] });
    case 'RESULTS_ENTERED':
      return err('INVALID_STATE_TRANSITION');
  }
}

/** The draw state machine: DRAFT → OPEN → CLOSED → RESULTS_ENTERED, forward only. */
export function nextDrawState(ctx: DrawTransitionContext, event: DrawEvent): Result<DrawTransition, DrawTransitionError> {
  const cutoffPassed = ctx.now >= ctx.schedule.cutoffAt;

  switch (event) {
    case 'OPEN':
      if (ctx.status !== 'DRAFT') return err('INVALID_STATE_TRANSITION');
      // A draw whose cut-off has passed could never sell; opening it is refused (Q15).
      if (cutoffPassed) return err('CUTOFF_PASSED');
      return ok({ status: 'OPEN', path: ['OPEN'] });

    case 'CLOSE':
      if (ctx.status !== 'OPEN') return err('INVALID_STATE_TRANSITION');
      return ok({ status: 'CLOSED', path: ['CLOSED'] });

    case 'ENTER_RESULTS':
      return enterResults(ctx.status, cutoffPassed);

    case 'CORRECT_RESULTS':
      if (ctx.status !== 'RESULTS_ENTERED') return err('INVALID_STATE_TRANSITION');
      if (ctx.anyTicketPaid) return err('RESULTS_LOCKED_PAID');
      return ok({ status: 'RESULTS_ENTERED', path: [] });
  }
}
