/**
 * The database enforces the money rules a second time (brief: "PostgreSQL enforces the money
 * rules a second time"). Each test breaks one rule directly in SQL and expects the named constraint
 * or guard trigger to refuse it.
 */
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import type { Transaction } from 'kysely';
import type { Database } from '../../src/db/schema';
import { createFixtures, drawValues, enterResults, expectConstraint, inRollback, insertTicket, testDb, WHOLE_SECOND_NOW, type Fixtures } from './support';

/** Inserts a bare ticket with an explicit sold_at expression. */
const insertTicketAt = (trx: Transaction<Database>, f: Fixtures, soldAt: ReturnType<typeof sql<Date>>) =>
  trx
    .insertInto('ticket')
    .values({
      code: `S${crypto.randomUUID().replace(/[^0-9]/g, '').padEnd(9, '0').slice(0, 9)}`,
      draw_id: f.drawId,
      seller_id: f.sellerId,
      branch_id: f.branchId,
      idempotency_key: crypto.randomUUID(),
      total_stake: 100n,
      sold_at: soldAt,
      language: 'es',
    })
    .execute();

const db = testDb();
afterAll(() => db.destroy());

describe('limit counters (I-1, L-7)', () => {
  it('consumed can never exceed the key limit, so a limit can never be lowered below what is sold', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      await trx.insertInto('limit_counter').values({ draw_id: f.drawId, key_id: 'SINGLE:001', bet_type: 'SINGLE', numbers: [1], limit_amount: 2000n }).execute();
      const counter = trx.updateTable('limit_counter').where('draw_id', '=', f.drawId).where('key_id', '=', 'SINGLE:001');

      await counter.set({ consumed: 1800n }).execute();
      await expectConstraint(trx, 'limit_counter_within_limit', () => counter.set({ consumed: 2100n }).execute());
      await expectConstraint(trx, 'limit_counter_within_limit', () => counter.set({ limit_amount: 1700n }).execute());
      await counter.set({ limit_amount: 1800n }).execute(); // lowering exactly to consumed is allowed
      await counter.set({ limit_amount: 5000n }).execute(); // raising is allowed
      await expectConstraint(trx, 'limit_counter_consumed_non_negative', () => counter.set({ consumed: -100n }).execute());
      await expectConstraint(trx, 'limit_counter_limit_whole_pesos', () => counter.set({ limit_amount: 5050n }).execute());
    });
  });

  it('the draw total can never exceed the draw limit', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const total = trx.updateTable('draw_total_counter').where('draw_id', '=', f.drawId);
      await expectConstraint(trx, 'draw_total_within_limit', () => total.set({ consumed: 5_000_100n }).execute());
      await total.set({ consumed: 4_000_000n }).execute();
      await expectConstraint(trx, 'draw_total_within_limit', () => total.set({ limit_amount: 3_000_000n }).execute());
      await expectConstraint(trx, 'draw_total_limit_whole_pesos', () => total.set({ limit_amount: 0n }).execute());
      await expectConstraint(trx, 'draw_total_consumed_non_negative', () => total.set({ consumed: -1n }).execute());
    });
  });

  it('a counter key must have valid numbers for its bet type', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const insert = (bet_type: 'SINGLE' | 'PAIR' | 'TRIPLE', numbers: number[]) =>
        trx.insertInto('limit_counter').values({ draw_id: f.drawId, key_id: `${bet_type}:${numbers.join('-')}`, bet_type, numbers, limit_amount: 2000n }).execute();
      await expectConstraint(trx, 'limit_counter_numbers', () => insert('PAIR', [45, 27])); // not sorted
      await expectConstraint(trx, 'limit_counter_numbers', () => insert('PAIR', [7, 7])); // not distinct
      await expectConstraint(trx, 'limit_counter_numbers', () => insert('TRIPLE', [1, 2])); // wrong count
      await expectConstraint(trx, 'limit_counter_numbers', () => insert('SINGLE', [-1])); // negative
      await insert('TRIPLE', [1, 50, 100]);
    });
  });
});

describe('draws (D-1, D-2, P-8, I-6)', () => {
  it('schedule must satisfy open_at < cutoff_at ≤ draw_at, in whole seconds', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const base = drawValues(f.lotteryId);
      await expectConstraint(trx, 'draw_schedule_order', () => trx.insertInto('draw').values({ ...base, cutoff_at: base.open_at }).execute());
      await expectConstraint(trx, 'draw_schedule_order', () => trx.insertInto('draw').values({ ...base, draw_at: sql<Date>`now() + interval '1 day 1 hour'` }).execute());
      await expectConstraint(trx, 'draw_times_whole_seconds', () =>
        trx.insertInto('draw').values({ ...base, cutoff_at: sql<Date>`date_trunc('second', now()) + interval '1 day 4 hours 500 milliseconds'` }).execute(),
      );
      await trx.insertInto('draw').values({ ...base, cutoff_at: base.draw_at }).execute(); // cutoff = draw is allowed
    });
  });

  it('payouts and limits must be positive (2-of-3 may be 0 only when off; limits in whole pesos)', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const base = drawValues(f.lotteryId);
      await expectConstraint(trx, 'draw_payouts_positive', () => trx.insertInto('draw').values({ ...base, pair_first_third: 0n }).execute());
      await expectConstraint(trx, 'draw_two_of_three', () => trx.insertInto('draw').values({ ...base, triple_two_of_three: 0n }).execute());
      await trx.insertInto('draw').values({ ...base, triple_two_of_three: 0n, triple_two_of_three_enabled: false }).execute();
      await expectConstraint(trx, 'draw_default_limits_whole_pesos', () => trx.insertInto('draw').values({ ...base, default_limit_pair: 2050n }).execute());
    });
  });

  it('status never moves backwards', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const draw = trx.updateTable('draw').where('id', '=', f.drawId);
      await expectConstraint(trx, 'draw_status_forward_only', () => draw.set({ status: 'DRAFT' }).execute());
      await draw.set({ status: 'CLOSED' }).execute();
      await expectConstraint(trx, 'draw_status_forward_only', () => draw.set({ status: 'OPEN' }).execute());
    });
  });

  it('schedule (once sales have started, D-8) and payouts are locked once the draw is open; default limits may still change', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const draw = trx.updateTable('draw').where('id', '=', f.drawId);
      await expectConstraint(trx, 'draw_config_locked', () => draw.set({ single_first: 70n }).execute());
      // The fixture draw opened an hour ago, so sales have started: its times are locked (D-8).
      await expectConstraint(trx, 'draw_schedule_locked', () => draw.set({ cutoff_at: sql<Date>`cutoff_at + interval '10 minutes'` }).execute());
      await expectConstraint(trx, 'draw_schedule_locked', () => draw.set({ open_at: sql<Date>`open_at + interval '2 hours'` }).execute());
      await expectConstraint(trx, 'draw_config_locked', () => draw.set({ triple_two_of_three_enabled: false }).execute());
      await draw.set({ default_limit_single: 3000n }).execute();

      const draft = await trx.insertInto('draw').values(drawValues(f.lotteryId)).returning('id').executeTakeFirstOrThrow();
      await trx.updateTable('draw').where('id', '=', draft.id).set({ single_first: 70n }).execute(); // DRAFT is editable
    });
  });

  it('D-9: only a DRAFT draw (and its counters) can be deleted; an opened draw and its counters cannot', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      await expectConstraint(trx, 'draw_delete_draft_only', () => trx.deleteFrom('draw_total_counter').where('draw_id', '=', f.drawId).execute());
      await expectConstraint(trx, 'draw_delete_draft_only', () => trx.deleteFrom('draw').where('id', '=', f.drawId).execute());

      const draft = await trx.insertInto('draw').values(drawValues(f.lotteryId)).returning('id').executeTakeFirstOrThrow();
      await trx.insertInto('draw_total_counter').values({ draw_id: draft.id, limit_amount: 5_000_000n }).execute();
      await trx.deleteFrom('draw_total_counter').where('draw_id', '=', draft.id).execute();
      await trx.deleteFrom('draw').where('id', '=', draft.id).execute();
      expect(await trx.selectFrom('draw').select('id').where('id', '=', draft.id).execute()).toEqual([]);
    });
  });

  it('D-8: an OPEN draw before its opening time may change its times (cut-off still in the future); its payouts stay locked', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      // drawValues opens tomorrow: opened now, not on sale until then.
      const { id } = await trx.insertInto('draw').values({ ...drawValues(f.lotteryId), status: 'OPEN' }).returning('id').executeTakeFirstOrThrow();
      const draw = trx.updateTable('draw').where('id', '=', id);
      await draw.set({ open_at: sql<Date>`${WHOLE_SECOND_NOW} - interval '1 minute'`, cutoff_at: sql<Date>`${WHOLE_SECOND_NOW} + interval '2 hours'`, draw_at: sql<Date>`${WHOLE_SECOND_NOW} + interval '3 hours'` }).execute();
      // Opening time now passed: locked again.
      await expectConstraint(trx, 'draw_schedule_locked', () => draw.set({ cutoff_at: sql<Date>`cutoff_at + interval '1 hour'`, draw_at: sql<Date>`draw_at + interval '1 hour'` }).execute());

      const { id: other } = await trx.insertInto('draw').values({ ...drawValues(f.lotteryId), status: 'OPEN' }).returning('id').executeTakeFirstOrThrow();
      const second = trx.updateTable('draw').where('id', '=', other);
      await expectConstraint(trx, 'draw_schedule_locked', () =>
        second.set({ open_at: sql<Date>`${WHOLE_SECOND_NOW} - interval '2 hours'`, cutoff_at: sql<Date>`${WHOLE_SECOND_NOW} - interval '1 second'`, draw_at: sql<Date>`${WHOLE_SECOND_NOW}` }).execute(),
      );
      await expectConstraint(trx, 'draw_config_locked', () => second.set({ single_first: 70n }).execute());
      await second.set({ status: 'CLOSED' }).execute();
      await expectConstraint(trx, 'draw_schedule_locked', () => second.set({ draw_at: sql<Date>`draw_at + interval '1 hour'` }).execute());
    });
  });

  it('results are all-or-nothing and present exactly when status is RESULTS_ENTERED', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const draw = trx.updateTable('draw').where('id', '=', f.drawId);
      await expectConstraint(trx, 'draw_results_complete', () => draw.set({ result_1: 1 }).execute());
      await expectConstraint(trx, 'draw_results_iff_entered', () => draw.set({ result_1: 1, result_2: 2, result_3: 3 }).execute());
      await expectConstraint(trx, 'draw_results_iff_entered', () => draw.set({ status: 'RESULTS_ENTERED' }).execute());
      await draw.set({ status: 'RESULTS_ENTERED', result_1: 1, result_2: 2, result_3: 3 }).execute();
    });
  });
});

describe('tickets (I-2, I-3, M-3)', () => {
  it('the idempotency key is unique: a retried sale cannot create a second ticket', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const key = crypto.randomUUID();
      await insertTicket(trx, f, { idempotencyKey: key });
      await expectConstraint(trx, 'ticket_idempotency_key_unique', () => insertTicket(trx, f, { idempotencyKey: key }));
    });
  });

  it('no ticket can be sold before open_at or on a draw that is not OPEN', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      await trx.updateTable('draw').where('id', '=', f.drawId).set({ status: 'CLOSED' }).execute();
      await expectConstraint(trx, 'ticket_sold_in_window', () => insertTicket(trx, f));

      const notYetOpen = await trx
        .insertInto('draw')
        .values({ ...drawValues(f.lotteryId), status: 'OPEN' }) // opens tomorrow
        .returning('id')
        .executeTakeFirstOrThrow();
      await expectConstraint(trx, 'ticket_sold_in_window', () => insertTicket(trx, { ...f, drawId: notYetOpen.id }));
    });
  });

  it('the real clock decides the cut-off: a sale whose sold_at is before the cut-off but whose insert lands after it is rejected (C-1)', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      // A draw whose cut-off has already passed: the current whole second (≤ the clock at every
      // later statement). No sleeping, so the result does not depend on how fast the machine is.
      const draw = await trx
        .insertInto('draw')
        .values({
          ...drawValues(f.lotteryId),
          status: 'OPEN',
          open_at: sql<Date>`date_trunc('second', clock_timestamp()) - interval '1 hour'`,
          cutoff_at: sql<Date>`date_trunc('second', clock_timestamp())`,
          draw_at: sql<Date>`date_trunc('second', clock_timestamp())`,
        })
        .returning(['id', 'cutoff_at'])
        .executeTakeFirstOrThrow();
      const g = { ...f, drawId: draw.id };

      // As if the sale read the clock 1 ms before the cut-off and then waited on a lock. The trigger
      // checks the real clock against the cut-off first, so this is rejected whatever the delay.
      await expectConstraint(trx, 'ticket_sold_in_window', () => insertTicketAt(trx, g, sql<Date>`${draw.cutoff_at}::timestamptz - interval '1 millisecond'`));
      // And a sale that reads the clock now is rejected too.
      await expectConstraint(trx, 'ticket_sold_in_window', () => insertTicket(trx, g));
    });
  });

  it('sold_at must be the current time: not stale, not in the future (C-1)', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      await expectConstraint(trx, 'ticket_sold_at_current', () => insertTicketAt(trx, f, sql<Date>`clock_timestamp() - interval '59 minutes'`));
      await expectConstraint(trx, 'ticket_sold_at_current', () => insertTicketAt(trx, f, sql<Date>`clock_timestamp() - interval '6 seconds'`));
      await expectConstraint(trx, 'ticket_sold_at_current', () => insertTicketAt(trx, f, sql<Date>`clock_timestamp() + interval '2 seconds'`));
      // Slightly old is accepted. 1 s old against the 5 s tolerance leaves 4 s for the statement to
      // reach the trigger, so a slow machine cannot turn this into a rejection.
      await insertTicketAt(trx, f, sql<Date>`clock_timestamp() - interval '1 second'`);
    });
  });

  it('the seller must be an active seller of the ticket branch', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      await expectConstraint(trx, 'ticket_seller_branch', () => insertTicket(trx, { ...f, branchId: f.otherBranchId }));
      await expectConstraint(trx, 'ticket_seller_branch', () => insertTicket(trx, { ...f, sellerId: f.adminId, branchId: f.branchId }));
      await trx.updateTable('app_user').where('id', '=', f.sellerId).set({ active: false }).execute();
      await expectConstraint(trx, 'ticket_seller_branch', () => insertTicket(trx, f));
    });
  });

  it('money columns reject negative or fractional-peso amounts', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      await expectConstraint(trx, 'ticket_total_stake_whole_pesos', () => insertTicket(trx, f, { stake: 150n }));
      const ticketId = await insertTicket(trx, f);
      await expectConstraint(trx, 'ticket_prize_non_negative', () => trx.updateTable('ticket').where('id', '=', ticketId).set({ prize: -1n }).execute());
      await expectConstraint(trx, 'ticket_line_prize_non_negative', () => trx.updateTable('ticket_line').where('ticket_id', '=', ticketId).set({ prize: -1n }).execute());
      await expectConstraint(trx, 'ticket_line_stake_whole_pesos', () =>
        trx.insertInto('ticket_line').values({ ticket_id: ticketId, line_index: 1, bet_type: 'SINGLE', numbers: [2], limit_key_id: 'SINGLE:002', stake: 99n, single_first: 60n, single_second: 8n, single_third: 4n }).execute(),
      );
    });
  });

  it('a line stores exactly the payout snapshot for its bet type, with valid numbers', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const ticketId = await insertTicket(trx, f);
      const line = { ticket_id: ticketId, line_index: 1, limit_key_id: 'x', stake: 100n };
      await expectConstraint(trx, 'ticket_line_snapshot', () => trx.insertInto('ticket_line').values({ ...line, bet_type: 'PAIR', numbers: [1, 2], single_first: 60n, single_second: 8n, single_third: 4n }).execute());
      await expectConstraint(trx, 'ticket_line_snapshot', () =>
        trx.insertInto('ticket_line').values({ ...line, bet_type: 'TRIPLE', numbers: [1, 2, 3], triple_all: 20000n, triple_two_of_three: 0n, triple_two_of_three_enabled: true }).execute(),
      );
      await expectConstraint(trx, 'ticket_line_numbers', () => trx.insertInto('ticket_line').values({ ...line, bet_type: 'PAIR', numbers: [2, 1], pair_first_second: 1000n, pair_first_third: 1000n, pair_second_third: 100n }).execute());
      await trx.insertInto('ticket_line').values({ ...line, bet_type: 'TRIPLE', numbers: [1, 2, 3], triple_all: 20000n, triple_two_of_three: 0n, triple_two_of_three_enabled: false }).execute();
    });
  });

  it('sale data and payout snapshots never change; tickets and lines are never deleted', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const ticketId = await insertTicket(trx, f);
      await expectConstraint(trx, 'ticket_sale_immutable', () => trx.updateTable('ticket').where('id', '=', ticketId).set({ total_stake: 1000n }).execute());
      await expectConstraint(trx, 'ticket_line_immutable', () => trx.updateTable('ticket_line').where('ticket_id', '=', ticketId).set({ single_first: 99n }).execute());
      await expectConstraint(trx, 'ticket_line_no_delete', () => trx.deleteFrom('ticket_line').where('ticket_id', '=', ticketId).execute());
      await expectConstraint(trx, 'ticket_no_delete', () => trx.deleteFrom('ticket').where('id', '=', ticketId).execute());
      await expectConstraint(trx, 'ticket_new_unpaid', () =>
        trx.insertInto('ticket').values({ code: '0000000BBB', draw_id: f.drawId, seller_id: f.sellerId, branch_id: f.branchId, idempotency_key: crypto.randomUUID(), total_stake: 100n, sold_at: sql<Date>`clock_timestamp()`, prize: 500n, language: 'es' }).execute(),
      );
    });
  });
});

describe('payment (Y-2, I-5)', () => {
  const pay = (trx: Parameters<Parameters<typeof inRollback>[1]>[0], ticketId: string, payerId: string) =>
    trx
      .updateTable('ticket')
      .set({ paid_at: sql<Date>`now()`, paid_by: payerId })
      .where('id', '=', ticketId)
      .where('paid_at', 'is', null)
      .where('prize', '>', 0n)
      .executeTakeFirst();

  it('the conditional UPDATE pays a winner exactly once, and never a loser or an unsettled ticket', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const winner = await insertTicket(trx, f);
      const loser = await insertTicket(trx, f);

      await enterResults(trx, f);
      expect((await pay(trx, winner, f.adminId)).numUpdatedRows).toBe(0n); // prize not computed yet: NULL

      await trx.updateTable('ticket').where('id', '=', winner).set({ prize: 30_000n }).execute();
      await trx.updateTable('ticket').where('id', '=', loser).set({ prize: 0n }).execute();

      expect((await pay(trx, loser, f.adminId)).numUpdatedRows).toBe(0n);
      expect((await pay(trx, winner, f.sellerId)).numUpdatedRows).toBe(1n);
      expect((await pay(trx, winner, f.adminId)).numUpdatedRows).toBe(0n); // second payment

      const row = await trx.selectFrom('ticket').select(['paid_by', 'prize']).where('id', '=', winner).executeTakeFirstOrThrow();
      expect(row).toEqual({ paid_by: f.sellerId, prize: 30_000n });
    });
  });

  it('a losing ticket cannot be marked paid even by a direct UPDATE; payer and time go together', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const loser = await insertTicket(trx, f);
      await enterResults(trx, f);
      await trx.updateTable('ticket').where('id', '=', loser).set({ prize: 0n }).execute();
      await expectConstraint(trx, 'ticket_paid_only_winners', () => trx.updateTable('ticket').where('id', '=', loser).set({ paid_at: sql<Date>`now()`, paid_by: f.adminId }).execute());
      await trx.updateTable('ticket').where('id', '=', loser).set({ prize: 100n }).execute();
      await expectConstraint(trx, 'ticket_payment_complete', () => trx.updateTable('ticket').where('id', '=', loser).set({ paid_at: sql<Date>`now()` }).execute());
    });
  });

  it('a paid ticket can never change: no re-payment, no prize change (ticket or line)', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const ticketId = await insertTicket(trx, f);
      await enterResults(trx, f);
      await trx.updateTable('ticket').where('id', '=', ticketId).set({ prize: 30_000n }).execute();
      await trx.updateTable('ticket_line').where('ticket_id', '=', ticketId).set({ prize: 30_000n }).execute();
      expect((await pay(trx, ticketId, f.sellerId)).numUpdatedRows).toBe(1n);

      const ticket = trx.updateTable('ticket').where('id', '=', ticketId);
      await expectConstraint(trx, 'ticket_paid_immutable', () => ticket.set({ prize: 0n }).execute());
      await expectConstraint(trx, 'ticket_paid_immutable', () => ticket.set({ paid_by: f.adminId }).execute());
      await expectConstraint(trx, 'ticket_paid_immutable', () => trx.updateTable('ticket_line').where('ticket_id', '=', ticketId).set({ prize: 0n }).execute());
    });
  });

  it('a ticket with a NULL prize can never be paid, even by a direct UPDATE (results entered, prize not computed)', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const ticketId = await insertTicket(trx, f);
      await enterResults(trx, f);
      expect((await pay(trx, ticketId, f.adminId)).numUpdatedRows).toBe(0n);
      await expectConstraint(trx, 'ticket_paid_only_winners', () =>
        trx.updateTable('ticket').where('id', '=', ticketId).set({ paid_at: sql<Date>`now()`, paid_by: f.adminId }).execute(),
      );
    });
  });

  it('a ticket can be paid only after results are entered, even with a prize set (draw OPEN or CLOSED)', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const ticketId = await insertTicket(trx, f);
      await trx.updateTable('ticket').where('id', '=', ticketId).set({ prize: 30_000n }).execute();
      await expectConstraint(trx, 'ticket_paid_after_results', () => pay(trx, ticketId, f.adminId));
      await trx.updateTable('draw').where('id', '=', f.drawId).set({ status: 'CLOSED' }).execute();
      await expectConstraint(trx, 'ticket_paid_after_results', () => pay(trx, ticketId, f.adminId));
      await enterResults(trx, f);
      expect((await pay(trx, ticketId, f.adminId)).numUpdatedRows).toBe(1n);
    });
  });

  it('results cannot be corrected once any ticket in the draw is paid (D-6)', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const ticketId = await insertTicket(trx, f);
      const draw = trx.updateTable('draw').where('id', '=', f.drawId);
      await draw.set({ status: 'RESULTS_ENTERED', result_1: 1, result_2: 2, result_3: 3 }).execute();
      await draw.set({ result_1: 4, result_2: 5, result_3: 6 }).execute(); // correction allowed: nothing paid
      await trx.updateTable('ticket').where('id', '=', ticketId).set({ prize: 30_000n }).execute();
      expect((await pay(trx, ticketId, f.adminId)).numUpdatedRows).toBe(1n);
      await expectConstraint(trx, 'draw_results_locked_paid', () => draw.set({ result_1: 7 }).execute());
    });
  });
});

describe('users', () => {
  it('a seller has exactly one branch and an admin none; usernames are lower-case', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const user = { password_hash: 'x', display_name: 'X' };
      await expectConstraint(trx, 'app_user_seller_has_branch', () => trx.insertInto('app_user').values({ ...user, username: 'no.branch', role: 'SELLER', branch_id: null }).execute());
      await expectConstraint(trx, 'app_user_seller_has_branch', () => trx.insertInto('app_user').values({ ...user, username: 'admin.branch', role: 'ADMIN', branch_id: f.branchId }).execute());
      await expectConstraint(trx, 'app_user_username_format', () => trx.insertInto('app_user').values({ ...user, username: 'Mixed.Case', role: 'ADMIN', branch_id: null }).execute());
      await expectConstraint(trx, 'app_user_username_unique', () => trx.insertInto('app_user').values({ ...user, username: 'test.admin', role: 'ADMIN', branch_id: null }).execute());
    });
  });
});

describe('ticket prints (Phase 6)', () => {
  it('one original per ticket; copies only after it; never changed or deleted', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const ticketId = await insertTicket(trx, f);
      const print = (isCopy: boolean, by = f.sellerId) => trx.insertInto('ticket_print').values({ ticket_id: ticketId, printed_by: by, is_copy: isCopy }).execute();
      await expectConstraint(trx, 'ticket_print_copy_after_original', () => print(true));
      await print(false);
      await expectConstraint(trx, 'ticket_print_one_original', () => print(false, f.adminId));
      await print(true);
      await print(true, f.adminId);
      await expectConstraint(trx, 'ticket_print_no_update', () => trx.updateTable('ticket_print').where('ticket_id', '=', ticketId).set({ is_copy: false }).execute());
      await expectConstraint(trx, 'ticket_print_no_delete', () => trx.deleteFrom('ticket_print').where('ticket_id', '=', ticketId).execute());
    });
  });

  it('only the ticket\'s seller or an admin can print, and not before the sale', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const ticketId = await insertTicket(trx, f);
      const other = await trx
        .insertInto('app_user')
        .values({ username: 'other.seller', display_name: 'Other', role: 'SELLER', password_hash: 'x', branch_id: f.otherBranchId })
        .returning('id')
        .executeTakeFirstOrThrow();
      await expectConstraint(trx, 'ticket_print_by_seller_or_admin', () => trx.insertInto('ticket_print').values({ ticket_id: ticketId, printed_by: other.id, is_copy: false }).execute());
      await expectConstraint(trx, 'ticket_print_after_sale', () =>
        trx.insertInto('ticket_print').values({ ticket_id: ticketId, printed_by: f.sellerId, is_copy: false, printed_at: sql<Date>`clock_timestamp() - interval '1 hour'` }).execute(),
      );
    });
  });

  it('the print language is part of the immutable sale data', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      const ticketId = await insertTicket(trx, f);
      await expectConstraint(trx, 'ticket_sale_immutable', () => trx.updateTable('ticket').where('id', '=', ticketId).set({ language: 'en' }).execute());
      await expectConstraint(trx, 'ticket_language', () =>
        trx.insertInto('ticket').values({ code: '0000000CCC', draw_id: f.drawId, seller_id: f.sellerId, branch_id: f.branchId, idempotency_key: crypto.randomUUID(), total_stake: 100n, sold_at: sql<Date>`clock_timestamp()`, language: 'fr' as 'es' }).execute(),
      );
    });
  });
});
