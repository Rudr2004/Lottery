import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database, UserRole } from '../db/schema';
import { authenticate, SESSION_HOURS, type SessionUser } from '../services/auth';
import { apiError } from './errors';

export const SESSION_COOKIE = 'lottery_session';

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
}

export interface AuthOptions {
  readonly db: Kysely<Database>;
  readonly cookieSecure: boolean;
}

/** Loads the session user (if any) on every request. Routes declare who may call them with `requireRole`. */
export function registerAuth(app: FastifyInstance, { db }: AuthOptions): void {
  app.decorateRequest('user', null);
  app.addHook('onRequest', async (request) => {
    const token = request.cookies[SESSION_COOKIE];
    request.user = token ? await authenticate(db, token) : null;
  });
}

export function setSessionCookie(reply: FastifyReply, token: string, secure: boolean): void {
  void reply.setCookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: SESSION_HOURS * 3600 });
}

export function clearSessionCookie(reply: FastifyReply): void {
  void reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

/** preHandler: the caller must be logged in with one of the given roles. Enforced on the server, always. */
export function requireRole(...roles: UserRole[]): preHandlerAsyncHookHandler {
  return (request: FastifyRequest) => {
    if (!request.user) return Promise.reject(apiError('UNAUTHENTICATED'));
    if (!roles.includes(request.user.role)) return Promise.reject(apiError('FORBIDDEN'));
    return Promise.resolve();
  };
}

/** The logged-in user (after requireRole). */
export function currentUser(request: FastifyRequest): SessionUser {
  if (!request.user) throw apiError('UNAUTHENTICATED');
  return request.user;
}
