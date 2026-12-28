import { DEFAULT_SETTINGS, linePrize } from '@lottery/rules-core';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { soldLineFromRow } from '../../src/db/mappers';
import { checkInvariants } from '../../src/services/invariants';
import { call, createHarness, dbNow, insertDraw, loginAll, resetWorld, saleOf, type Sessions, type World } from './harness';

/**
 * Phase 4: concurrency through the HTTP API against the real database. Requests are fired in
 * parallel with a pool of 25 connections, so their transactions really overlap in PostgreSQL.
 *
 * No test depends on how fast the machine is: outcomes are checked as "one of the allowed
 * outcomes", never "this one won the race", and the one test that needs time to pass first proves
 * the sale is waiting on the lock before the cut-off (with seconds of margin), then waits on the
 * database clock.
 *
 * After every test the invariant checker re-reads the whole database (invariants 1–7).
 */
/** Long, many-round tests: a generous limit so a loaded machine cannot time them out. */
const LONG = 600_000;

const h = createHarness({ poolSize: 25 });
afterAll(() => h.close());
let world: World;
let s: Sessions;
beforeEach(async () => {
  world = await resetWorld(h.db);
  s = await loginAll(h.app);
});
afterEach(async () => {
  await expectInvariants();
});

async function expectInvariants(): Promise<void> {
  const report = await checkInvariants(h.db, DEFAULT_SETTINGS);
  expect(report.violations).toEqual([]);
}

type Line = { betType: string; numbers: number[]; stake: string };
const single = (n: number, stake: string): Line => ({ betType: 'SINGLE', numbers: [n], stake });
const pair = (a: number, b: number, stake: string): Line => ({ betType: 'PAIR', numbers: [a, b], stake });
const triple = (a: number, b: number, c: number, stake: string): Line => ({ betType: 'TRIPLE', numbers: [a, b, c], stake });
const sell = (cookie: string, drawId: string, lines: Line[]) => call(h.app, 'POST', '/api/tickets', cookie, saleOf(drawId, lines));
const newDraw = (totalLimit = 5_000_000n) => insertDraw(h.db, world.lotteryId, { status: 'OPEN', openOffset: '-1 hour', cutoffOffset: '1 hour', totalLimit });

/** PostgreSQL's own count of deadlocks detected in the test database. */
async function deadlocks(): Promise<bigint> {
  const { rows } = await sql<{ deadlocks: bigint }>`SELECT deadlocks FROM pg_stat_database WHERE datname = current_database()`.execute(h.db);
  return rows[0]!.deadlocks;
}

async function counter(drawId: string, keyId: string) {
  return h.db.selectFrom('limit_counter').select(['consumed', 'limit_amount']).where('draw_id', '=', drawId).where('key_id', '=', keyId).executeTakeFirstOrThrow();
}

async function stakedOnKey(drawId: string, keyId: string): Promise<bigint> {
  const row = await h.db
    .selectFrom('ticket_line as l')
    .innerJoin('ticket as t', 't.id', 'l.ticket_id')
    .select((eb) => eb.fn.coalesce(eb.fn.sum<bigint>('l.stake'), sql<bigint>`0`).as('sum'))
    .where('t.draw_id', '=', drawId)
    .where('l.limit_key_id', '=', keyId)
    .executeTakeFirstOrThrow();
  return BigInt(row.sum);
}

describe('limits under concurrency (invariant 1, L-4)', () => {
  it('20 parallel RD$5 sales on single 01 with a RD$20 limit: exactly 4 succeed; consumed = 20 = Σ tickets', async () => {
    for (let round = 0; round < 5; round++) {
      const drawId = await newDraw();
      const sellers = [s.sellerA, s.sellerB];
      const responses = await Promise.all(Array.from({ length: 20 }, (_, i) => sell(sellers[i % 2]!, drawId, [single(1, '500')])));

      const created = responses.filter((r) => r.statusCode === 201);
      const rejected = responses.filter((r) => r.statusCode !== 201);
      expect(created).toHaveLength(4);
      for (const r of rejected) {
        // Every rejection saw the key full: available RD$0.
        expect(r.json()).toEqual({ error: { code: 'LIMIT_EXCEEDED', lines: [{ lineIndex: 0, keyId: 'SINGLE:001', available: '0' }] } });
      }
      expect(await counter(drawId, 'SINGLE:001')).toEqual({ consumed: 2000n, limit_amount: 2000n });
      expect(await stakedOnKey(drawId, 'SINGLE:001')).toBe(2000n);
      await expectInvariants();
    }
  }, LONG);

  it('overlapping keys in opposite orders and mixed bet types, 50 rounds: no deadlocks, invariants after every round', async () => {
    const before = await deadlocks();
    // Every ticket below is RD$12. Key limits RD$20 except single 01 (override RD$5), draw total
    // RD$50: in each round some tickets fit, some are refused by a key limit (the third ticket
    // always is: RD$6 on single 01) and some by the draw total.
    const tickets: Line[][] = [
      [single(1, '300'), single(2, '300'), pair(1, 2, '300'), triple(1, 2, 3, '300')],
      [triple(3, 2, 1, '300'), pair(2, 1, '300'), single(2, '300'), single(1, '300')],
      [pair(1, 2, '600'), single(1, '600')],
      [single(2, '600'), pair(2, 1, '600')],
      [triple(2, 3, 1, '400'), single(3, '400'), single(1, '400')],
      [single(3, '400'), triple(1, 3, 2, '400'), single(2, '400')],
      [pair(3, 1, '600'), pair(2, 3, '600')],
      [pair(3, 2, '600'), pair(1, 3, '600')],
    ];
    const outcomes = { sold: 0, limit: 0, drawLimit: 0 };
    for (let round = 0; round < 50; round++) {
      const drawId = await newDraw(5000n);
      expect((await call(h.app, 'PUT', `/api/draws/${drawId}/limits/keys`, s.admin, { betType: 'SINGLE', numbers: [1], limit: '500' })).statusCode).toBe(200);
      const order = round % 2 === 0 ? tickets : [...tickets].reverse();
      const responses = await Promise.all(order.map((lines, i) => sell(i % 2 === 0 ? s.sellerA : s.sellerB, drawId, lines)));
      for (const r of responses) {
        if (r.statusCode === 201) outcomes.sold++;
        else {
          // A deadlock would surface as a 500 (PostgreSQL aborts one transaction): never allowed.
          expect(r.statusCode, r.body).toBe(409);
          const code: string = r.json().error.code;
          expect(['LIMIT_EXCEEDED', 'DRAW_LIMIT_EXCEEDED']).toContain(code);
          if (code === 'LIMIT_EXCEEDED') outcomes.limit++;
          else outcomes.drawLimit++;
        }
      }
      await expectInvariants();
    }
    expect(await deadlocks()).toBe(before);
    // Sanity, true by construction whatever the interleaving: the first ticket to commit always
    // fits (sold ≥ 1 per round); the RD$50 total admits at most 4 of the 8 RD$12 tickets
    // (≥ 4 refusals per round); the third ticket never fits single 01's RD$5 (≥ 1 key refusal).
    expect(outcomes.sold).toBeGreaterThanOrEqual(50);
    expect(outcomes.limit + outcomes.drawLimit).toBeGreaterThanOrEqual(50 * 4);
    expect(outcomes.limit).toBeGreaterThanOrEqual(50);
  }, LONG);
});

describe('close vs sale (C-3, invariant 2)', () => {
  it('a sale racing an early close either commits before the close or is refused with DRAW_NOT_OPEN; never sold after closed_at', async () => {
    let soldTotal = 0;
    let refusedTotal = 0;
    for (let round = 0; round < 20; round++) {
      const drawId = await newDraw();
      const sales = Array.from({ length: 10 }, (_, i) => () => sell(i % 2 === 0 ? s.sellerA : s.sellerB, drawId, [single(10 + i, '100')]));
      const close = () => call(h.app, 'POST', `/api/draws/${drawId}/close`, s.admin);
      // The close is fired in the middle of the sales.
      const responses = await Promise.all([...sales.slice(0, 5).map((f) => f()), close(), ...sales.slice(5).map((f) => f())]);
      const closeResponse = responses[5]!;
      expect(closeResponse.statusCode, closeResponse.body).toBe(200);
      const saleResponses = responses.filter((_, i) => i !== 5);
      for (const r of saleResponses) {
        if (r.statusCode === 201) soldTotal++;
        else {
          expect(r.json()).toEqual({ error: { code: 'DRAW_NOT_OPEN' } });
          refusedTotal++;
        }
      }
      const draw = await h.db.selectFrom('draw').select(['status', 'closed_at']).where('id', '=', drawId).executeTakeFirstOrThrow();
      expect(draw.status).toBe('CLOSED');
      const tickets = await h.db.selectFrom('ticket').select(['code', 'sold_at']).where('draw_id', '=', drawId).execute();
      expect(tickets).toHaveLength(saleResponses.filter((r) => r.statusCode === 201).length);
      for (const t of tickets) expect(t.sold_at.getTime()).toBeLessThan(draw.closed_at!.getTime());
      await expectInvariants();
    }
    expect(soldTotal + refusedTotal).toBe(200);
  }, LONG);
});

describe('results correction vs payment (C-2, invariants 4 and 5)', () => {
  it('never a paid ticket whose stored prize differs from what the final results give', async () => {
    const tally = { correctionWon: 0, paymentWon: 0 };
    for (let round = 0; round < 20; round++) {
      const drawId = await newDraw();
      // Results 1-2-3 then a correction to 3-1-2: every ticket's prize changes.
      const codes: string[] = [];
      for (const lines of [[single(1, '500')], [single(2, '300')], [single(3, '200')], [pair(1, 2, '100')], [single(50, '100')]]) {
        const r = await sell(s.sellerA, drawId, lines);
        expect(r.statusCode, r.body).toBe(201);
        codes.push(r.json().ticket.code as string);
      }
      await call(h.app, 'POST', `/api/draws/${drawId}/close`, s.admin);
      expect((await call(h.app, 'PUT', `/api/draws/${drawId}/results`, s.admin, { results: [1, 2, 3] })).statusCode).toBe(200);

      const payers = [s.sellerA, s.sellerB, s.admin];
      const payments = codes.flatMap((code, i) => [() => call(h.app, 'POST', `/api/tickets/${code}/pay`, payers[i % 3]), () => call(h.app, 'POST', `/api/tickets/${code}/pay`, payers[(i + 1) % 3])]);
      const correction = () => call(h.app, 'PUT', `/api/draws/${drawId}/results`, s.admin, { results: [3, 1, 2] });
      const fired = [...payments.slice(0, 4), correction, ...payments.slice(4)];
      if (round % 2 === 1) fired.reverse();
      const responses = await Promise.all(fired.map((f) => f()));
      const correctionResponse = responses[fired.indexOf(correction)]!;

      // The correction either succeeded (then no payment can have committed before it) or was
      // refused because a payment committed first.
      const paidCount = Number((await h.db.selectFrom('ticket').select((eb) => eb.fn.countAll<bigint>().as('n')).where('draw_id', '=', drawId).where('paid_at', 'is not', null).executeTakeFirstOrThrow()).n);
      if (correctionResponse.statusCode === 200) {
        tally.correctionWon++;
      } else {
        expect(correctionResponse.json()).toEqual({ error: { code: 'RESULTS_LOCKED_PAID' } });
        expect(paidCount).toBeGreaterThan(0);
        tally.paymentWon++;
      }
      for (const [i, r] of responses.entries()) {
        if (i === fired.indexOf(correction)) continue;
        if (r.statusCode !== 200) expect(['ALREADY_PAID', 'NOT_A_WINNER']).toContain(r.json().error.code);
      }

      // Direct check: every paid ticket's stored prize equals the prize under the FINAL results.
      const draw = await h.db.selectFrom('draw').select(['result_1', 'result_2', 'result_3']).where('id', '=', drawId).executeTakeFirstOrThrow();
      const final = [draw.result_1!, draw.result_2!, draw.result_3!] as const;
      expect(final).toEqual(correctionResponse.statusCode === 200 ? [3, 1, 2] : [1, 2, 3]);
      const paid = await h.db.selectFrom('ticket').select(['id', 'prize']).where('draw_id', '=', drawId).where('paid_at', 'is not', null).execute();
      for (const t of paid) {
        const lines = await h.db.selectFrom('ticket_line').selectAll().where('ticket_id', '=', t.id).execute();
        const expected = lines.reduce((sum, l) => sum + linePrize(soldLineFromRow(l), final, DEFAULT_SETTINGS), 0n);
        expect(t.prize).toBe(expected);
        expect(t.prize! > 0n).toBe(true);
      }
      await expectInvariants();
    }
    // Recorded, not asserted: which side wins is up to the scheduler.
    expect(tally.correctionWon + tally.paymentWon).toBe(20);
  }, LONG);
});

describe('a sale waiting on a lock past the cut-off (C-1, invariant 2)', () => {
  it('is refused with CUTOFF_PASSED through the API, because the clock is read after the locks', async () => {
    // Cut-off 6 whole seconds ahead (5-6 s from now, by the database clock).
    const drawId = await insertDraw(h.db, world.lotteryId, { status: 'OPEN', openOffset: '-1 hour', cutoffOffset: '6 seconds' });
    const { cutoff_at: cutoff } = await h.db.selectFrom('draw').select('cutoff_at').where('id', '=', drawId).executeTakeFirstOrThrow();

    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));

    // Another transaction holds the draw-total counter FOR UPDATE, as a concurrent sale would.
    const holder = h.db.transaction().execute(async (trx) => {
      await trx.selectFrom('draw_total_counter').select('consumed').where('draw_id', '=', drawId).forUpdate().execute();
      locked();
      await released;
      // Keep the lock until the database clock is past the cut-off.
      await sql`SELECT pg_sleep_until(${cutoff}::timestamptz + interval '50 milliseconds')`.execute(trx);
    });
    await isLocked;

    const sale = sell(s.sellerA, drawId, [single(1, '500')]);

    // Prove the sale is really waiting on that lock, and that it got there before the cut-off.
    const waitingBefore = await waitForLockWait();
    expect(waitingBefore.at).toBeLessThan(cutoff.getTime());
    release();
    await holder;

    const response = await sale;
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: { code: 'CUTOFF_PASSED' } });
    expect(await h.db.selectFrom('ticket').select('id').where('draw_id', '=', drawId).execute()).toEqual([]);
    expect((await h.db.selectFrom('draw_total_counter').select('consumed').where('draw_id', '=', drawId).executeTakeFirstOrThrow()).consumed).toBe(0n);
  });

  it('a sale that waits more than 5 s on a lock but finishes before the cut-off succeeds, with sold_at after the wait', async () => {
    // Proves the API reads the clock AFTER its locks (C-1). Had it read the clock before waiting,
    // the trigger would refuse the ticket: sold_at more than 5 s old. Cut-off 60 s away: wide margin.
    const drawId = await insertDraw(h.db, world.lotteryId, { status: 'OPEN', openOffset: '-1 hour', cutoffOffset: '60 seconds' });

    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    let releasedAt = 0;
    const holder = h.db.transaction().execute(async (trx) => {
      await trx.selectFrom('draw_total_counter').select('consumed').where('draw_id', '=', drawId).forUpdate().execute();
      locked();
      const waitStart = await released.then(() => dbNow(h.db));
      // Hold the lock 6 s by the database clock, longer than the trigger's 5 s tolerance.
      await sql`SELECT pg_sleep_until(to_timestamp(${waitStart / 1000}) + interval '6 seconds')`.execute(trx);
      releasedAt = await dbNow(h.db);
    });
    await isLocked;
    const sale = sell(s.sellerA, drawId, [single(1, '500')]);
    await waitForLockWait();
    release();
    await holder;

    const response = await sale;
    expect(response.statusCode, response.body).toBe(201);
    // The lock is released when the holder commits, after releasedAt was read.
    expect(new Date(response.json().ticket.soldAt).getTime()).toBeGreaterThanOrEqual(releasedAt);
  }, LONG);

  it('a sale within the cut-off second (cut-off = the current whole second) is refused with CUTOFF_PASSED', async () => {
    // cutoff_at = date_trunc('second', now): the clock is at or past it, never before. No sleeping.
    const drawId = await insertDraw(h.db, world.lotteryId, { status: 'OPEN', openOffset: '-1 hour', cutoffOffset: '0 seconds' });
    expect((await sell(s.sellerA, drawId, [single(1, '500')])).json()).toEqual({ error: { code: 'CUTOFF_PASSED' } });
  });
});

/** Polls pg_stat_activity until another backend in this database waits on a lock; returns when (DB clock). */
async function waitForLockWait(): Promise<{ at: number }> {
  for (let i = 0; i < 1000; i++) {
    const { rows } = await sql<{ n: bigint }>`
      SELECT count(*) AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`.execute(h.db);
    if (rows[0]!.n > 0n) return { at: await dbNow(h.db) };
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('the sale never waited on the lock');
}
