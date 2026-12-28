import { DEFAULT_SETTINGS } from '@lottery/rules-core';
import { sql, type Transaction } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/schema';
import { checkInvariants, type InvariantViolation } from '../../src/services/invariants';
import { inRollback } from '../db/support';
import { call, createHarness, insertDraw, loginAll, resetWorld, saleOf, type Sessions, type World } from './harness';

/**
 * The invariant checker is only useful if it fails when an invariant breaks. Each test builds a
 * consistent world through the API, confirms the checker passes, then plants one corruption with
 * the database guards switched off (inside a transaction that is rolled back) and expects the
 * checker to name that invariant.
 */
const h = createHarness();
afterAll(() => h.close());
let world: World;
let s: Sessions;
let codes: { winnerPaid: string; winnerUnpaid: string; loser: string; twoLines: string; openDraw: string };
let openDrawId: string;

type Line = { betType: string; numbers: number[]; stake: string };
const single = (n: number, stake: string): Line => ({ betType: 'SINGLE', numbers: [n], stake });
async function sell(cookie: string, drawId: string, lines: Line[]): Promise<string> {
  const response = await call(h.app, 'POST', '/api/tickets', cookie, saleOf(drawId, lines));
  expect(response.statusCode, response.body).toBe(201);
  return response.json().ticket.code as string;
}

beforeEach(async () => {
  world = await resetWorld(h.db);
  s = await loginAll(h.app);
  openDrawId = await insertDraw(h.db, world.lotteryId, { status: 'OPEN', openOffset: '-1 hour', cutoffOffset: '1 hour' });
  codes = {
    winnerPaid: await sell(s.sellerA, world.liveDrawId, [single(1, '500')]),
    winnerUnpaid: await sell(s.sellerB, world.liveDrawId, [single(2, '300')]),
    loser: await sell(s.sellerA, world.liveDrawId, [single(50, '200')]),
    twoLines: await sell(s.sellerB, world.liveDrawId, [single(60, '100'), { betType: 'PAIR', numbers: [7, 8], stake: '100' }]),
    openDraw: await sell(s.sellerA, openDrawId, [single(1, '100')]),
  };
  await call(h.app, 'POST', `/api/draws/${world.liveDrawId}/close`, s.admin);
  expect((await call(h.app, 'PUT', `/api/draws/${world.liveDrawId}/results`, s.admin, { results: [1, 2, 3] })).statusCode).toBe(200);
  expect((await call(h.app, 'POST', `/api/tickets/${codes.winnerPaid}/pay`, s.sellerB)).statusCode).toBe(200);
});

/** Runs `corrupt` with every user trigger off (table owner may do this), then the checker, all rolled back. */
async function violationsAfter(corrupt: (trx: Transaction<Database>) => Promise<void>): Promise<InvariantViolation[]> {
  let found: InvariantViolation[] = [];
  await inRollback(h.db, async (trx) => {
    for (const table of ['draw', 'ticket', 'ticket_line', 'limit_counter', 'draw_total_counter']) {
      await sql`ALTER TABLE ${sql.table(table)} DISABLE TRIGGER USER`.execute(trx);
    }
    await corrupt(trx);
    found = [...(await checkInvariants(trx, DEFAULT_SETTINGS)).violations];
  });
  return found;
}
const ticketId = async (trx: Transaction<Database>, code: string) => (await trx.selectFrom('ticket').select('id').where('code', '=', code).executeTakeFirstOrThrow()).id;
const invariantsOf = (violations: InvariantViolation[]) => [...new Set(violations.map((v) => v.invariant))].sort();

describe('checkInvariants', () => {
  it('passes on a consistent database built through the API', async () => {
    const report = await checkInvariants(h.db, DEFAULT_SETTINGS);
    expect(report.violations).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.counts).toEqual({ draws: 3, tickets: 5, lines: 6, counters: 6 });
  });

  it('1: a key counter that does not match the stakes sold, or a draw total that does not', async () => {
    const key = await violationsAfter((trx) => trx.updateTable('limit_counter').set({ consumed: sql`consumed - 100` }).where('key_id', '=', 'SINGLE:001').where('draw_id', '=', world.liveDrawId).execute().then(() => undefined));
    expect(invariantsOf(key)).toEqual([1]);
    expect(key[0]!.message).toMatch(/SINGLE:001: consumed 400 but tickets staked 500/);
    const total = await violationsAfter((trx) => trx.updateTable('draw_total_counter').set({ consumed: sql`consumed + 100` }).where('draw_id', '=', openDrawId).execute().then(() => undefined));
    expect(invariantsOf(total)).toEqual([1]);
  });

  it('1: a counter over its limit', async () => {
    // The CHECK forbids consumed > limit, so drop the CHECK inside the rolled-back transaction.
    const found = await violationsAfter(async (trx) => {
      await sql`ALTER TABLE limit_counter DROP CONSTRAINT limit_counter_within_limit`.execute(trx);
      await trx.updateTable('limit_counter').set({ limit_amount: 100n }).where('key_id', '=', 'SINGLE:001').where('draw_id', '=', world.liveDrawId).execute();
    });
    expect(found.map((v) => v.message)).toContainEqual(expect.stringMatching(/consumed 500 > limit 100/));
  });

  it('2: a ticket sold at or after the cut-off, or after an early close', async () => {
    const afterCutoff = await violationsAfter(async (trx) => {
      await trx.updateTable('ticket').set({ sold_at: sql`(SELECT cutoff_at FROM draw WHERE id = ${openDrawId})` }).where('id', '=', await ticketId(trx, codes.openDraw)).execute();
    });
    expect(invariantsOf(afterCutoff)).toEqual([2]);
    const afterClose = await violationsAfter(async (trx) => {
      await trx.updateTable('draw').set({ closed_at: sql`(SELECT min(sold_at) FROM ticket WHERE draw_id = ${world.liveDrawId})` }).where('id', '=', world.liveDrawId).execute();
    });
    expect(afterClose.map((v) => v.message)).toContainEqual(expect.stringMatching(/≥ closed_at/));
  });

  it('3: a ticket missing a line (total ≠ Σ lines), or with no lines', async () => {
    const found = await violationsAfter(async (trx) => {
      await trx.deleteFrom('ticket_line').where('ticket_id', '=', await ticketId(trx, codes.twoLines)).where('line_index', '=', 0).execute();
    });
    expect(invariantsOf(found)).toContain(3);
    expect(found.map((v) => v.message)).toContainEqual(expect.stringMatching(/total_stake 200 ≠ Σ line stakes 100/));
  });

  it('4: a stored prize that differs from the final results, or a prize before results', async () => {
    const wrong = await violationsAfter(async (trx) => {
      const id = await ticketId(trx, codes.winnerUnpaid);
      await trx.updateTable('ticket').set({ prize: sql`prize + 100` }).where('id', '=', id).execute();
    });
    expect(invariantsOf(wrong)).toContain(4);
    const early = await violationsAfter(async (trx) => {
      await trx.updateTable('ticket').set({ prize: 0n }).where('id', '=', await ticketId(trx, codes.openDraw)).execute();
    });
    expect(invariantsOf(early)).toEqual([4]);
  });

  it('5: a payment recorded before the results were entered', async () => {
    const found = await violationsAfter(async (trx) => {
      await trx.updateTable('ticket').set({ paid_at: sql`(SELECT results_entered_at FROM draw WHERE id = ${world.liveDrawId}) - interval '1 minute'` }).where('id', '=', await ticketId(trx, codes.winnerPaid)).execute();
    });
    expect(invariantsOf(found)).toEqual([5]);
  });

  it('6: status inconsistent with what the transitions recorded (results before the close)', async () => {
    const found = await violationsAfter(async (trx) => {
      await trx.updateTable('draw').set({ results_entered_at: sql`closed_at - interval '1 second'` }).where('id', '=', world.liveDrawId).execute();
    });
    expect(invariantsOf(found)).toContain(6);
    const draftWithTickets = await violationsAfter(async (trx) => {
      await trx.updateTable('draw').set({ status: 'DRAFT' }).where('id', '=', openDrawId).execute();
    });
    expect(draftWithTickets.map((v) => v.message)).toContainEqual(expect.stringMatching(/DRAFT with tickets/));
  });

  it("7: a ticket counted under a branch that is not its seller's", async () => {
    const branch = (await call(h.app, 'POST', '/api/branches', s.admin, { code: 'SUC-02', name: 'Sucursal Norte' })).json().branch;
    const found = await violationsAfter(async (trx) => {
      await trx.updateTable('ticket').set({ branch_id: branch.id }).where('id', '=', await ticketId(trx, codes.loser)).execute();
    });
    expect(invariantsOf(found)).toEqual([7]);
  });
});
