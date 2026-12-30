/**
 * Error codes shared by rules-core, the API and the web app. The API returns codes, never UI text;
 * the web app maps each code to es/en text.
 *
 * The first group is the list from the brief. The second group covers inputs the brief's list does
 * not name (see docs/DECISIONS.md).
 */
export const ERROR_CODES = [
  'AUTH_INVALID',
  'FORBIDDEN',
  'DRAW_NOT_OPEN',
  'CUTOFF_PASSED',
  'INVALID_NUMBER',
  'DUPLICATE_NUMBERS',
  'INVALID_STAKE',
  'LIMIT_EXCEEDED',
  'DRAW_LIMIT_EXCEEDED',
  'LIMIT_BELOW_CONSUMED',
  'PAYOUTS_LOCKED',
  'RESULTS_NOT_ALLOWED_YET',
  'RESULTS_LOCKED_PAID',
  'NOT_A_WINNER',
  'ALREADY_PAID',
  'TICKET_NOT_FOUND',
  'SELLER_INACTIVE',

  'EMPTY_TICKET',
  'TOO_MANY_LINES',
  'INVALID_PAYOUT',
  'INVALID_LIMIT',
  'LIMIT_DECREASE_NOT_ALLOWED',
  'INVALID_SCHEDULE',
  'INVALID_STATE_TRANSITION',
  'RESULTS_NOT_ENTERED',
  // D-8: an opened draw's times change only until its opening time.
  'SCHEDULE_LOCKED',
  // D-9: only a DRAFT draw can be deleted.
  'DRAW_NOT_DELETABLE',
  // C-10: a seller cancels their own ticket only within the cancellation window after the sale.
  'CANCEL_WINDOW_PASSED',
  // C-10: a cancellation is final; a cancelled ticket can be neither cancelled again nor paid.
  'ALREADY_CANCELLED',
  'TICKET_CANCELLED',

  // API-level codes (not business rules): malformed input, missing session, unknown or duplicate
  // records, unexpected failures.
  'INVALID_REQUEST',
  'UNAUTHENTICATED',
  'NOT_FOUND',
  'ALREADY_EXISTS',
  'INTERNAL_ERROR',

  // Rate limits (Q17): too many failed logins for one username from one address; too many
  // ticket-code requests (lookup, pay) in one session. Both carry retryAfterSeconds.
  'AUTH_RATE_LIMITED',
  'RATE_LIMITED',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];
