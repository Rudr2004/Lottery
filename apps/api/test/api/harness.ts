import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { sql, type Kysely } from 'kysely';
import { expect } from 'vitest';
import { buildApp } from '../../src/app';
import type { Database } from '../../src/db/schema';
import type { RateLimits } from '../../src/http/rate-limits';
import { seed, type SeedResult } from '../../src/db/seed';
import { testDb } from '../db/support';

export const PASSWORD = 'test-password';

export interface Harness {
  db: Kysely<Database>;
  app: FastifyInstance;
  close: () => Promise<void>;
}

/**
 * The app on the test database. `poolSize` bounds how many requests run in PostgreSQL at once
 * (concurrency tests use 25, like the server's pool of 20+). `rateLimits` overrides Q17's limits.
 */
export function createHarness(options: { rateLimits?: RateLimits; poolSize?: number; trustProxy?: boolean } = {}): Harness {
  const db = testDb(options.poolSize ?? 4);
  const app = buildApp({ db, ...(options.rateLimits ? { rateLimits: options.rateLimits } : {}), ...(options.trustProxy ? { trustProxy: true } : {}) });
  return {
    db,
    app,
    close: async () => {
      await truncateAll(db);
      await app.close();
      await db.destroy();
    },
  };
}

/** Empties every table. TRUNCATE bypasses the row-level no-delete guards, which is what tests need. */
export async function truncateAll(db: Kysely<Database>): Promise<void> {
  await sql`TRUNCATE session, ticket_print, ticket_line, ticket, limit_counter, draw_total_counter, draw, app_user, branch, lottery CASCADE`.execute(db);
}

export interface World extends SeedResult {
  /** An OPEN draw that opened an hour ago and cuts off in an hour (seed payouts and limits). */
  liveDrawId: string;
}

/** Fresh data: the seed (users, branch, lottery, a draw) plus a draw that is open for sale right now. */
export async function resetWorld(db: Kysely<Database>): Promise<World> {
  await truncateAll(db);
  const seeded = await db.transaction().execute((trx) => seed(trx, { password: PASSWORD, date: '2026-01-15', drawStatus: 'DRAFT' }));
  const liveDrawId = await insertDraw(db, seeded.lotteryId, { status: 'OPEN', openOffset: '-1 hour', cutoffOffset: '1 hour' });
  return { ...seeded, liveDrawId };
}

/** Inserts a draw with seed payouts and RD$20 default limits, times relative to the database clock. */
export async function insertDraw(
  db: Kysely<Database>,
  lotteryId: string,
  { status, openOffset, cutoffOffset, totalLimit = 5_000_000n }: { status: 'DRAFT' | 'OPEN' | 'CLOSED'; openOffset: string; cutoffOffset: string; totalLimit?: bigint },
): Promise<string> {
  const base = sql<Date>`date_trunc('second', clock_timestamp())`;
  const draw = await db
    .insertInto('draw')
    .values({
      lottery_id: lotteryId,
      status,
      open_at: sql<Date>`${base} + ${openOffset}::interval`,
      cutoff_at: sql<Date>`${base} + ${cutoffOffset}::interval`,
      draw_at: sql<Date>`${base} + ${cutoffOffset}::interval + interval '10 minutes'`,
      single_first: 60n,
      single_second: 8n,
      single_third: 4n,
      pair_first_second: 1000n,
      pair_first_third: 1000n,
      pair_second_third: 100n,
      triple_all: 20000n,
      triple_two_of_three: 100n,
      triple_two_of_three_enabled: true,
      default_limit_single: 2000n,
      default_limit_pair: 2000n,
      default_limit_triple: 2000n,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db.insertInto('draw_total_counter').values({ draw_id: draw.id, limit_amount: totalLimit }).execute();
  return draw.id;
}

/** Logs in and returns the Cookie header value for later requests. */
export async function loginAs(app: FastifyInstance, username: string, password = PASSWORD): Promise<string> {
  const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
  expect(response.statusCode, response.body).toBe(200);
  const cookie = response.cookies.find((c) => c.name === 'lottery_session');
  if (!cookie) throw new Error('no session cookie');
  return `lottery_session=${cookie.value}`;
}

export interface Sessions {
  admin: string;
  sellerA: string;
  sellerB: string;
}

export async function loginAll(app: FastifyInstance): Promise<Sessions> {
  const [admin, sellerA, sellerB] = await Promise.all([loginAs(app, 'admin'), loginAs(app, 'vendedor.a'), loginAs(app, 'vendedor.b')]);
  return { admin, sellerA, sellerB };
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export async function call(app: FastifyInstance, method: Method, url: string, cookie?: string, payload?: unknown): Promise<LightMyRequestResponse> {
  const response = await app.inject({ method, url, ...(cookie ? { headers: { cookie } } : {}), ...(payload === undefined ? {} : { payload: payload as object }) });
  assertMoneyAsStrings(response);
  return response;
}

const MONEY_KEY = /(stake|amount|prize|consumed|limit|total|sales|payout|available|net|paid$|unpaid|first|second|third|all|twoOfThree|SINGLE|PAIR|TRIPLE)/i;

/**
 * C-4: in every JSON response, money (and payout multipliers) is a string of digits, never a JSON
 * number. Counts (`tickets`, `winningTickets`), line indexes, bet numbers and `retryAfterSeconds`
 * are plain numbers.
 */
export function assertMoneyAsStrings(response: LightMyRequestResponse): void {
  if (!response.headers['content-type']?.toString().includes('application/json')) return;
  const walk = (value: unknown, path: string): void => {
    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(v, `${path}[${i}]`));
    } else if (value !== null && typeof value === 'object') {
      for (const [key, v] of Object.entries(value)) {
        const here = `${path}.${key}`;
        if (typeof v === 'number' && MONEY_KEY.test(key) && !/^(tickets|winningTickets|lineIndex|percentUsed|retryAfterSeconds)$/.test(key)) {
          throw new Error(`money field ${here} is a JSON number (${v}); money must be a string of centavos`);
        }
        walk(v, here);
      }
    }
  };
  walk(response.json(), '$');
}

/**
 * The database clock (clock_timestamp()) in epoch milliseconds. Tests compare server times with
 * this, never with the test process's Date.now(): the server decides with the database clock.
 */
export async function dbNow(db: Kysely<Database>): Promise<number> {
  const { rows } = await sql<{ ms: string }>`SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::text AS ms`.execute(db);
  return Number(rows[0]!.ms);
}

/** Asserts a server timestamp lies between two database-clock readings taken around the request. */
export function expectBetween(iso: string, before: number, after: number): void {
  const t = new Date(iso).getTime();
  expect(t).toBeGreaterThanOrEqual(before);
  expect(t).toBeLessThanOrEqual(after);
}

/**
 * Draw input for POST/PUT /api/draws, times relative to `now` (from dbNow), whole seconds, with the
 * -04:00 offset the web app sends. The margins are minutes, so request time never matters.
 */
export function drawInput(now: number, lotteryId: string, { openInMinutes = 60, cutoffInMinutes = 240, drawInMinutes = 250 } = {}) {
  const at = (minutes: number) => {
    const t = new Date(Math.floor(now / 1000) * 1000 + minutes * 60_000 - 4 * 3600_000);
    return `${t.toISOString().slice(0, 19)}-04:00`;
  };
  return {
    lotteryId,
    openAt: at(openInMinutes),
    cutoffAt: at(cutoffInMinutes),
    drawAt: at(drawInMinutes),
    payouts: {
      single: { first: '60', second: '8', third: '4' },
      pair: { firstSecond: '1000', firstThird: '1000', secondThird: '100' },
      triple: { all: '20000', twoOfThree: '100', twoOfThreeEnabled: true },
    },
    defaultLimits: { SINGLE: '2000', PAIR: '2000', TRIPLE: '2000' },
    totalLimit: '5000000',
  };
}

export const saleOf = (drawId: string, lines: { betType: string; numbers: number[]; stake: string }[], idempotencyKey: string = crypto.randomUUID()) => ({
  drawId,
  idempotencyKey,
  lines,
});
