import type { ErrorCode } from '@lottery/rules-core';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';

/** HTTP status for each error code. The body always carries the code; the web app translates it. */
const STATUS: Readonly<Record<ErrorCode, number>> = {
  AUTH_INVALID: 401,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  SELLER_INACTIVE: 403,
  NOT_FOUND: 404,
  TICKET_NOT_FOUND: 404,
  INVALID_REQUEST: 400,
  INVALID_NUMBER: 400,
  DUPLICATE_NUMBERS: 400,
  INVALID_STAKE: 400,
  EMPTY_TICKET: 400,
  TOO_MANY_LINES: 400,
  INVALID_PAYOUT: 400,
  INVALID_LIMIT: 400,
  INVALID_SCHEDULE: 400,
  ALREADY_EXISTS: 409,
  DRAW_NOT_OPEN: 409,
  CUTOFF_PASSED: 409,
  LIMIT_EXCEEDED: 409,
  DRAW_LIMIT_EXCEEDED: 409,
  LIMIT_BELOW_CONSUMED: 409,
  LIMIT_DECREASE_NOT_ALLOWED: 409,
  PAYOUTS_LOCKED: 409,
  SCHEDULE_LOCKED: 409,
  DRAW_NOT_DELETABLE: 409,
  CANCEL_WINDOW_PASSED: 409,
  ALREADY_CANCELLED: 409,
  TICKET_CANCELLED: 409,
  INVALID_STATE_TRANSITION: 409,
  RESULTS_NOT_ALLOWED_YET: 409,
  RESULTS_LOCKED_PAID: 409,
  RESULTS_NOT_ENTERED: 409,
  NOT_A_WINNER: 409,
  ALREADY_PAID: 409,
  INTERNAL_ERROR: 500,
  AUTH_RATE_LIMITED: 429,
  RATE_LIMITED: 429,
};

export class ApiError extends Error {
  readonly statusCode: number;
  constructor(
    readonly code: ErrorCode,
    readonly details: Readonly<Record<string, unknown>> = {},
  ) {
    super(code);
    this.statusCode = STATUS[code];
  }
}

export const apiError = (code: ErrorCode, details: Record<string, unknown> = {}): ApiError => new ApiError(code, details);

/**
 * Database backstops (named constraints and guard triggers) mapped to codes. The services check
 * every rule first, so these fire only if application code has a bug or a race slips past it; the
 * client still gets a meaningful code instead of a 500.
 */
const CONSTRAINT_CODES: Readonly<Record<string, ErrorCode>> = {
  lottery_name_unique: 'ALREADY_EXISTS',
  branch_code_unique: 'ALREADY_EXISTS',
  app_user_username_unique: 'ALREADY_EXISTS',
  limit_counter_within_limit: 'LIMIT_EXCEEDED',
  draw_total_within_limit: 'DRAW_LIMIT_EXCEEDED',
  ticket_sold_in_window: 'CUTOFF_PASSED',
  ticket_seller_branch: 'FORBIDDEN',
  draw_config_locked: 'PAYOUTS_LOCKED',
  draw_schedule_locked: 'SCHEDULE_LOCKED',
  draw_delete_draft_only: 'DRAW_NOT_DELETABLE',
  draw_status_forward_only: 'INVALID_STATE_TRANSITION',
  draw_results_locked_paid: 'RESULTS_LOCKED_PAID',
  ticket_paid_after_results: 'RESULTS_NOT_ENTERED',
  ticket_paid_only_winners: 'NOT_A_WINNER',
  ticket_paid_immutable: 'ALREADY_PAID',
  // Migration 0008: cancellation, commission and managers.
  ticket_cancel_while_selling: 'CUTOFF_PASSED',
  ticket_cancel_immutable: 'ALREADY_CANCELLED',
  ticket_cancelled_not_paid: 'TICKET_CANCELLED',
  ticket_cancelled_no_prize: 'TICKET_CANCELLED',
  app_user_manager_is_manager: 'INVALID_REQUEST',
  app_user_manager_only_sellers: 'INVALID_REQUEST',
  app_user_commission_range: 'INVALID_REQUEST',
};

export interface PgError {
  code?: string;
  constraint?: string;
}

export const isPgError = (error: unknown): error is PgError & Error =>
  error instanceof Error && typeof (error as PgError).code === 'string' && /^[0-9A-Z]{5}$/.test((error as PgError).code!);

export function isConstraintViolation(error: unknown, constraint: string): boolean {
  return isPgError(error) && error.constraint === constraint;
}

export function errorHandler(error: FastifyError | Error, request: FastifyRequest, reply: FastifyReply): void {
  if (error instanceof ApiError) {
    void reply.code(error.statusCode).send({ error: { code: error.code, ...error.details } });
    return;
  }
  if (isPgError(error) && error.constraint && CONSTRAINT_CODES[error.constraint]) {
    const code = CONSTRAINT_CODES[error.constraint]!;
    request.log.warn({ constraint: error.constraint }, 'database backstop rejected a write');
    void reply.code(STATUS[code]).send({ error: { code } });
    return;
  }
  const status = (error as FastifyError).statusCode;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    // Malformed JSON, wrong content type, body too large…
    void reply.code(400).send({ error: { code: 'INVALID_REQUEST' } });
    return;
  }
  request.log.error(error);
  void reply.code(500).send({ error: { code: 'INTERNAL_ERROR' } });
}
