import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { SESSION_COOKIE } from './auth-plugin';
import { apiError, ApiError } from './errors';

/** Q17, Q19. Both windows are one minute; the store is in memory (one API process in the POC). */
export interface RateLimits {
  /** Failed logins allowed per minute for one username from one IP address. Default 5. */
  readonly loginFailuresPerMinute: number;
  /** Ticket codes that do not exist (lookup or pay) allowed per minute in one session. Default 10. */
  readonly unknownTicketCodesPerMinute: number;
}

export const DEFAULT_RATE_LIMITS: RateLimits = Object.freeze({ loginFailuresPerMinute: 5, unknownTicketCodesPerMinute: 10 });

const WINDOW_MS = 60_000;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

function usernameOf(request: FastifyRequest): string {
  const body = request.body as { username?: unknown } | undefined;
  return typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';
}

/**
 * Login guard: at most `loginFailuresPerMinute` FAILED attempts per (username, IP).
 *
 * Reserve, then refund: every attempt first takes a slot; the slot is given back unless the
 * attempt failed with AUTH_INVALID. So successes (and SELLER_INACTIVE, which needs the right
 * password) do not count, and even a burst of parallel guesses gets at most `max` password checks:
 * once the slots are taken, further attempts are refused (AUTH_RATE_LIMITED, retryAfterSeconds)
 * without checking the password, so a correct guess after the limit does not get in either.
 */
export function loginGuard(app: FastifyInstance, limits: RateLimits) {
  const failures = app.createRateLimit({
    max: limits.loginFailuresPerMinute,
    timeWindow: WINDOW_MS,
    keyGenerator: (request) => `login|${request.ip}|${usernameOf(request)}`,
  });
  return async <T>(request: FastifyRequest, attempt: () => Promise<T>): Promise<T> => {
    const slot = await failures(request);
    if (!slot.isAllowed && slot.isExceeded) {
      await failures(request, { refund: true }); // a refused attempt is not a failed password check
      throw apiError('AUTH_RATE_LIMITED', { retryAfterSeconds: slot.ttlInSeconds });
    }
    try {
      const result = await attempt();
      await failures(request, { refund: true });
      return result;
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'AUTH_INVALID')) await failures(request, { refund: true });
      throw error;
    }
  };
}

/**
 * Ticket-code guard (Q19): only codes that do NOT exist count, 10 per minute per session (keyed by a
 * hash of the session token, or the IP without a session). Lookups and payments of codes that
 * exist never use up the allowance. One limiter serves both routes (lookup and pay).
 *
 * Once the session has used up its misses, every ticket-code request in that session is refused
 * with RATE_LIMITED until the window ends, existing codes included. Otherwise the answer itself
 * would tell a guesser which codes exist (200 for a real code, 429 for a miss) and the limit would
 * not slow guessing at all. A cashier only reaches this state after 10 wrong codes in a minute.
 */
export function ticketCodeGuard(app: FastifyInstance, limits: RateLimits) {
  const misses = app.createRateLimit({
    max: limits.unknownTicketCodesPerMinute,
    timeWindow: WINDOW_MS,
    keyGenerator: (request) => {
      const token = request.cookies[SESSION_COOKIE];
      return token ? `ticket-code|session|${sha256(token)}` : `ticket-code|ip|${request.ip}`;
    },
  });
  return async <T>(request: FastifyRequest, attempt: () => Promise<T>): Promise<T> => {
    const before = await misses(request, { increment: false });
    if (!before.isAllowed && before.isExceeded) throw apiError('RATE_LIMITED', { retryAfterSeconds: before.ttlInSeconds });
    try {
      return await attempt();
    } catch (error) {
      if (error instanceof ApiError && error.code === 'TICKET_NOT_FOUND') await misses(request);
      throw error;
    }
  };
}
