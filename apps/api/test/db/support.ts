import { sql, type Kysely, type Transaction } from 'kysely';
import { expect } from 'vitest';
import { createDb, createPool } from '../../src/db/connection';
import type { Database } from '../../src/db/schema';

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://lottery:lottery@localhost:5433/lottery_test';

export function testDb(max = 4): Kysely<Database> {
  return createDb(createPool(TEST_DATABASE_URL, { max }));
}

class Rollback extends Error {}

/** Runs `fn` in a transaction that is always rolled back, so tests leave no data behind. */
export async function inRollback(db: Kysely<Database>, fn: (trx: Transaction<Database>) => Promise<void>): Promise<void> {
  try {
    await db.transaction().execute(async (trx) => {
      await fn(trx);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

/** Asserts that `fn` fails on the named constraint (CHECK, UNIQUE or a guard trigger), then recovers the transaction. */
export async function expectConstraint(trx: Transaction<Database>, constraint: string, fn: () => Promise<unknown>): Promise<void> {
  await sql`SAVEPOINT expect_constraint`.execute(trx);
  let caught: unknown = undefined;
  try {
    await fn();
  } catch (error) {
    caught = error;
  }
  await sql`ROLLBACK TO SAVEPOINT expect_constraint`.execute(trx);
  expect(caught, `expected a violation of ${constraint}`).toBeInstanceOf(Error);
  expect((caught as { constraint?: string }).constraint).toBe(constraint);
}

export const WHOLE_SECOND_NOW = sql<Date>`date_trunc('second', now())`;

export interface Fixtures {
  lotteryId: string;
  branchId: string;
  otherBranchId: string;
  adminId: string;
  sellerId: string;
  drawId: string;
}

/** An OPEN draw that opened an hour ago and cuts off in an hour, plus a branch, a seller and an admin. */
export async function createFixtures(trx: Transaction<Database>): Promise<Fixtures> {
  const lottery = await trx.insertInto('lottery').values({ name: 'Test lottery' }).returning('id').executeTakeFirstOrThrow();
  const [branch, otherBranch] = await trx
    .insertInto('branch')
    .values([
      { code: 'T-01', name: 'Test branch' },
      { code: 'T-02', name: 'Other branch' },
    ])
    .returning('id')
    .execute();
  const admin = await trx
    .insertInto('app_user')
    .values({ username: 'test.admin', display_name: 'Admin', role: 'ADMIN', password_hash: 'x', branch_id: null })
    .returning('id')
    .executeTakeFirstOrThrow();
  const seller = await trx
    .insertInto('app_user')
    .values({ username: 'test.seller', display_name: 'Seller', role: 'SELLER', password_hash: 'x', branch_id: branch!.id })
    .returning('id')
    .executeTakeFirstOrThrow();
  const draw = await trx
    .insertInto('draw')
    .values({
      ...drawValues(lottery.id),
      status: 'OPEN',
      open_at: sql<Date>`${WHOLE_SECOND_NOW} - interval '1 hour'`,
      cutoff_at: sql<Date>`${WHOLE_SECOND_NOW} + interval '1 hour'`,
      draw_at: sql<Date>`${WHOLE_SECOND_NOW} + interval '70 minutes'`,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await trx.insertInto('draw_total_counter').values({ draw_id: draw.id, limit_amount: 5_000_000n }).execute();
  return { lotteryId: lottery.id, branchId: branch!.id, otherBranchId: otherBranch!.id, adminId: admin.id, sellerId: seller.id, drawId: draw.id };
}

/** Valid draw columns (seed payouts, RD$20 default limits) for a DRAFT draw starting tomorrow. */
export function drawValues(lotteryId: string) {
  return {
    lottery_id: lotteryId,
    open_at: sql<Date>`${WHOLE_SECOND_NOW} + interval '1 day'`,
    cutoff_at: sql<Date>`${WHOLE_SECOND_NOW} + interval '1 day 4 hours'`,
    draw_at: sql<Date>`${WHOLE_SECOND_NOW} + interval '1 day 5 hours'`,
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
  };
}

/** Moves the fixture draw to RESULTS_ENTERED with results 1-2-3 (direct SQL: no prize calculation). */
export async function enterResults(trx: Transaction<Database>, f: Fixtures): Promise<void> {
  await trx.updateTable('draw').where('id', '=', f.drawId).set({ status: 'RESULTS_ENTERED', result_1: 1, result_2: 2, result_3: 3 }).execute();
}

let ticketCounter = 0;

/** Inserts a ticket (sold now, inside the window) with one SINGLE line on number 1. */
export async function insertTicket(trx: Transaction<Database>, f: Fixtures, overrides: { idempotencyKey?: string; stake?: bigint } = {}) {
  ticketCounter += 1;
  const stake = overrides.stake ?? 500n;
  const ticket = await trx
    .insertInto('ticket')
    .values({
      code: `T${String(ticketCounter).padStart(9, '0')}`,
      draw_id: f.drawId,
      seller_id: f.sellerId,
      branch_id: f.branchId,
      idempotency_key: overrides.idempotencyKey ?? crypto.randomUUID(),
      total_stake: stake,
      sold_at: sql<Date>`clock_timestamp()`,
      language: 'es',
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await trx
    .insertInto('ticket_line')
    .values({ ticket_id: ticket.id, line_index: 0, bet_type: 'SINGLE', numbers: [1], limit_key_id: 'SINGLE:001', stake, single_first: 60n, single_second: 8n, single_third: 4n })
    .execute();
  return ticket.id;
}
