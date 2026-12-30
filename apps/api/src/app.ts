import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { DEFAULT_SETTINGS, assertValidSettings, type RulesSettings } from '@lottery/rules-core';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from './db/schema';
import { registerAuth } from './http/auth-plugin';
import { apiError, errorHandler } from './http/errors';
import { stringifyJson } from './http/json';
import { DEFAULT_RATE_LIMITS, type RateLimits } from './http/rate-limits';
import { DEFAULT_BUSINESS_NAME, type MoneyUnit } from './config';
import { registerRoutes } from './routes';

export interface AppOptions {
  readonly db: Kysely<Database>;
  readonly settings?: RulesSettings;
  readonly logger?: boolean;
  /** Send the session cookie only over HTTPS. Off for local development. */
  readonly cookieSecure?: boolean;
  /** Q17/Q19 rate limits; default 5 failed logins and 10 unknown ticket codes per minute. */
  readonly rateLimits?: RateLimits;
  /** Trust X-Forwarded-For from a reverse proxy (demo server), so rate limits see the client IP. */
  readonly trustProxy?: boolean;
  /** Printed at the top of every ticket (BUSINESS_NAME). */
  readonly businessName?: string;
  /** How amounts are shown (MONEY_UNIT): pesos or points. */
  readonly moneyUnit?: MoneyUnit;
}

/** Builds the Fastify app without listening, so tests can use `app.inject()`. */
export function buildApp(options: AppOptions): FastifyInstance {
  const settings = options.settings ?? DEFAULT_SETTINGS;
  assertValidSettings(settings);
  const cookieSecure = options.cookieSecure ?? false;
  const rateLimits = options.rateLimits ?? DEFAULT_RATE_LIMITS;

  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 256 * 1024, trustProxy: options.trustProxy ?? false });
  app.setReplySerializer((payload) => stringifyJson(payload));
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler((_request, reply) => {
    void reply.code(404).send({ error: { code: apiError('NOT_FOUND').code } });
  });

  void app.register(cookie);
  // Only the routes that ask for it are limited (login, ticket-code routes).
  void app.register(rateLimit, { global: false });
  void app.register((instance, _opts, done) => {
    registerAuth(instance, { db: options.db, cookieSecure });
    const businessName = options.businessName ?? DEFAULT_BUSINESS_NAME;
    // Public: the business name is shown on the login screen and in the header (it is printed on every ticket anyway).
    instance.get('/api/health', (_request, reply) => reply.send({ status: 'ok', business: { name: businessName, unit: options.moneyUnit ?? 'PESOS' } }));
    registerRoutes(instance, { db: options.db, settings, cookieSecure, rateLimits, businessName });
    done();
  });

  return app;
}
