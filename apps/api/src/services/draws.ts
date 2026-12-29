import {
  canDeleteDraw,
  canEditDrawConfig,
  canEditSchedule,
  canSell,
  isPositiveWholePesos,
  nextDrawState,
  validatePayoutTable,
  validateSchedule,
  type DrawEvent,
  type PayoutTable,
} from '@lottery/rules-core';
import { sql, type Kysely, type Transaction } from 'kysely';
import { readClock } from '../db/clock';
import { payoutTableFromDraw, resultsFromDraw, scheduleFromDraw } from '../db/mappers';
import type { Database, DrawRow } from '../db/schema';
import { LOCAL_TIME_ZONE, localTimestamp } from '../db/seed';
import { apiError } from '../http/errors';
import type { DrawInput, ScheduleInput } from '../http/schemas';

export interface DrawView {
  readonly id: string;
  readonly lottery: { readonly id: string; readonly name: string };
  readonly status: DrawRow['status'];
  readonly openAt: Date;
  readonly cutoffAt: Date;
  readonly drawAt: Date;
  readonly payouts: PayoutTable;
  readonly defaultLimits: { readonly SINGLE: bigint; readonly PAIR: bigint; readonly TRIPLE: bigint };
  readonly total: { readonly limit: bigint; readonly consumed: bigint; readonly available: bigint };
  readonly results: readonly [number, number, number] | null;
  readonly openedAt: Date | null;
  readonly closedAt: Date | null;
  readonly resultsEnteredAt: Date | null;
}

function drawQuery(db: Kysely<Database>) {
  return db
    .selectFrom('draw as d')
    .innerJoin('lottery as l', 'l.id', 'd.lottery_id')
    .innerJoin('draw_total_counter as c', 'c.draw_id', 'd.id')
    .selectAll('d')
    .select(['l.name as lottery_name', 'c.limit_amount as total_limit', 'c.consumed as total_consumed']);
}

type DrawQueryRow = Awaited<ReturnType<ReturnType<typeof drawQuery>['executeTakeFirstOrThrow']>>;

function toView(row: DrawQueryRow): DrawView {
  return {
    id: row.id,
    lottery: { id: row.lottery_id, name: row.lottery_name },
    status: row.status,
    openAt: row.open_at,
    cutoffAt: row.cutoff_at,
    drawAt: row.draw_at,
    payouts: payoutTableFromDraw(row),
    defaultLimits: { SINGLE: row.default_limit_single, PAIR: row.default_limit_pair, TRIPLE: row.default_limit_triple },
    total: { limit: row.total_limit, consumed: row.total_consumed, available: row.total_limit - row.total_consumed },
    results: resultsFromDraw(row),
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    resultsEnteredAt: row.results_entered_at,
  };
}

/** Draws, newest first; optionally only those whose open time falls on a local (Santo Domingo) date. */
export async function listDraws(db: Kysely<Database>, date?: string): Promise<DrawView[]> {
  let query = drawQuery(db).orderBy('d.open_at', 'desc');
  if (date) {
    query = query.where('d.open_at', '>=', localTimestamp(date, '00:00')).where('d.open_at', '<', sql<Date>`${localTimestamp(date, '00:00')} + interval '1 day'`);
  }
  return (await query.execute()).map(toView);
}

export async function getDraw(db: Kysely<Database>, id: string): Promise<DrawView> {
  const row = await drawQuery(db).where('d.id', '=', id).executeTakeFirst();
  if (!row) throw apiError('NOT_FOUND');
  return toView(row);
}

/** Draws a seller can sell on right now (rules-core canSell, by the database clock). */
export async function drawsOpenForSale(db: Kysely<Database>): Promise<{ draws: DrawView[]; upcoming: DrawView[]; serverNow: Date }> {
  const clock = await readClock(db);
  const rows = await drawQuery(db).where('d.status', '=', 'OPEN').orderBy('d.cutoff_at').execute();
  const draws = rows.filter((row) => canSell({ status: row.status, schedule: scheduleFromDraw(row) }, clock.ms).ok).map(toView);
  // Opened by the admin but before their opening time: canSell refuses them with DRAW_NOT_OPEN
  // (D-3) until then. Shown to sellers as "coming up" with a countdown to the opening time.
  const upcoming = rows
    .filter((row) => {
      const check = canSell({ status: row.status, schedule: scheduleFromDraw(row) }, clock.ms);
      return !check.ok && check.error === 'DRAW_NOT_OPEN';
    })
    .sort((a, b) => a.open_at.getTime() - b.open_at.getTime())
    .map(toView);
  return { draws, upcoming, serverNow: new Date(clock.ms) };
}

/** Draws with tickets sold by this seller, plus draws open for sale now (for "My sales"). */
export async function sellerDraws(db: Kysely<Database>, sellerId: string): Promise<DrawView[]> {
  const rows = await drawQuery(db)
    .where((eb) => eb.or([eb('d.status', '=', 'OPEN'), eb.exists(eb.selectFrom('ticket as t').select('t.id').whereRef('t.draw_id', '=', 'd.id').where('t.seller_id', '=', sellerId))]))
    .orderBy('d.open_at', 'desc')
    .execute();
  return rows.map(toView);
}

function validateDrawInput(input: DrawInput): void {
  const schedule = { openAt: input.openAt, cutoffAt: input.cutoffAt, drawAt: input.drawAt };
  // Whole seconds only (DECISIONS D12).
  if (!validateSchedule(schedule).ok || [input.openAt, input.cutoffAt, input.drawAt].some((t) => t % 1000 !== 0)) throw apiError('INVALID_SCHEDULE');
  if (!validatePayoutTable(input.payouts).ok) throw apiError('INVALID_PAYOUT');
  const limits = [input.defaultLimits.SINGLE, input.defaultLimits.PAIR, input.defaultLimits.TRIPLE, input.totalLimit];
  if (!limits.every(isPositiveWholePesos)) throw apiError('INVALID_LIMIT');
}

function drawColumns(input: DrawInput) {
  const { single, pair, triple } = input.payouts;
  return {
    lottery_id: input.lotteryId,
    open_at: new Date(input.openAt),
    cutoff_at: new Date(input.cutoffAt),
    draw_at: new Date(input.drawAt),
    single_first: single.first,
    single_second: single.second,
    single_third: single.third,
    pair_first_second: pair.firstSecond,
    pair_first_third: pair.firstThird,
    pair_second_third: pair.secondThird,
    triple_all: triple.all,
    triple_two_of_three: triple.twoOfThree,
    triple_two_of_three_enabled: triple.twoOfThreeEnabled,
    default_limit_single: input.defaultLimits.SINGLE,
    default_limit_pair: input.defaultLimits.PAIR,
    default_limit_triple: input.defaultLimits.TRIPLE,
  };
}

async function assertLotteryExists(db: Kysely<Database>, lotteryId: string): Promise<void> {
  const lottery = await db.selectFrom('lottery').select('id').where('id', '=', lotteryId).executeTakeFirst();
  if (!lottery) throw apiError('NOT_FOUND');
}

export async function createDraw(db: Kysely<Database>, input: DrawInput): Promise<DrawView> {
  validateDrawInput(input);
  const id = await db.transaction().execute(async (trx) => {
    await assertLotteryExists(trx, input.lotteryId);
    const draw = await trx.insertInto('draw').values(drawColumns(input)).returning('id').executeTakeFirstOrThrow();
    await trx.insertInto('draw_total_counter').values({ draw_id: draw.id, limit_amount: input.totalLimit }).execute();
    return draw.id;
  });
  return getDraw(db, id);
}

/** Edits a draw's schedule, payouts and limits. Only in DRAFT (PAYOUTS_LOCKED otherwise). */
export async function updateDraw(db: Kysely<Database>, id: string, input: DrawInput): Promise<DrawView> {
  validateDrawInput(input);
  await db.transaction().execute(async (trx) => {
    const draw = await lockDraw(trx, id, 'update');
    const editable = canEditDrawConfig(draw.status);
    if (!editable.ok) throw apiError(editable.error);
    await assertLotteryExists(trx, input.lotteryId);
    await trx.updateTable('draw').set(drawColumns(input)).where('id', '=', id).execute();
    // In DRAFT nothing is sold, so the total counter's consumed is 0 and any positive limit fits.
    await trx.updateTable('draw_total_counter').set({ limit_amount: input.totalLimit }).where('draw_id', '=', id).execute();
  });
  return getDraw(db, id);
}

/**
 * D-8: changes only the times. In DRAFT any valid schedule; an OPEN draw only until its opening
 * time, with the cut-off still in the future (rules-core canEditSchedule, database clock). The
 * draw row is locked FOR UPDATE, so a sale (FOR SHARE) waits and then reads the new times.
 */
export async function updateDrawSchedule(db: Kysely<Database>, id: string, input: ScheduleInput): Promise<DrawView> {
  if ([input.openAt, input.cutoffAt, input.drawAt].some((t) => t % 1000 !== 0)) throw apiError('INVALID_SCHEDULE'); // whole seconds (D12)
  await db.transaction().execute(async (trx) => {
    const draw = await lockDraw(trx, id, 'update');
    const clock = await readClock(trx);
    const allowed = canEditSchedule({ status: draw.status, schedule: scheduleFromDraw(draw) }, input, clock.ms);
    if (!allowed.ok) throw apiError(allowed.error);
    await trx
      .updateTable('draw')
      .set({ open_at: new Date(input.openAt), cutoff_at: new Date(input.cutoffAt), draw_at: new Date(input.drawAt) })
      .where('id', '=', id)
      .execute();
  });
  return getDraw(db, id);
}

/**
 * D-9: deletes a DRAFT draw with its counters (its total and any per-number limits set while it
 * was a draft). A draft was never on sale, so nothing else refers to it. The draw row is locked
 * FOR UPDATE first (C-8), so an Open running at the same moment either finishes first (and the
 * delete is refused) or finds the draw gone.
 */
export async function deleteDraw(db: Kysely<Database>, id: string): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const draw = await lockDraw(trx, id, 'update');
    const allowed = canDeleteDraw(draw.status);
    if (!allowed.ok) throw apiError(allowed.error);
    await trx.deleteFrom('limit_counter').where('draw_id', '=', id).execute();
    await trx.deleteFrom('draw_total_counter').where('draw_id', '=', id).execute();
    await trx.deleteFrom('draw').where('id', '=', id).execute();
  });
}

/** Locks the draw row: FOR SHARE (sale, payment, limit change) or FOR UPDATE (status changes, edits). Always the first lock (C-8). */
export async function lockDraw(trx: Transaction<Database>, id: string, mode: 'share' | 'update'): Promise<DrawRow> {
  const query = trx.selectFrom('draw').selectAll().where('id', '=', id);
  const draw = await (mode === 'share' ? query.forShare() : query.forUpdate()).executeTakeFirst();
  if (!draw) throw apiError('NOT_FOUND');
  return draw;
}

/** OPEN or CLOSE (early or after the cut-off), decided by rules-core nextDrawState with the database clock. */
export async function changeDrawStatus(db: Kysely<Database>, id: string, event: Extract<DrawEvent, 'OPEN' | 'CLOSE'>): Promise<DrawView> {
  await db.transaction().execute(async (trx) => {
    const draw = await lockDraw(trx, id, 'update');
    const clock = await readClock(trx);
    const next = nextDrawState({ status: draw.status, schedule: scheduleFromDraw(draw), now: clock.ms, anyTicketPaid: false }, event);
    if (!next.ok) throw apiError(next.error);
    const at = sql<Date>`${clock.text}::timestamptz`;
    await trx
      .updateTable('draw')
      .set({ status: next.value.status, ...(event === 'OPEN' ? { opened_at: at } : { closed_at: at }) })
      .where('id', '=', id)
      .execute();
  });
  return getDraw(db, id);
}

export { LOCAL_TIME_ZONE };
