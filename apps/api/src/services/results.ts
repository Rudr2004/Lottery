import { linePrize, nextDrawState, validateResults, type DrawResults, type RulesSettings } from '@lottery/rules-core';
import { sql, type Kysely, type Transaction } from 'kysely';
import { readClock } from '../db/clock';
import { scheduleFromDraw, soldLineFromRow } from '../db/mappers';
import type { Database, DrawRow } from '../db/schema';
import { apiError } from '../http/errors';
import { getDraw, lockDraw } from './draws';

export interface PrizeSummary {
  readonly results: DrawResults;
  readonly tickets: number;
  readonly winningTickets: number;
  readonly totalPayout: bigint;
}

interface ComputedPrizes extends PrizeSummary {
  readonly linePrizes: { ticketId: string; lineIndex: number; prize: bigint }[];
  readonly ticketPrizes: Map<string, bigint>;
}

/** Every line's prize from its payout snapshot (rules-core linePrize); ticket prize = sum of its lines. */
async function computePrizes(db: Kysely<Database>, drawId: string, results: DrawResults, settings: RulesSettings): Promise<ComputedPrizes> {
  const lines = await db
    .selectFrom('ticket_line as l')
    .innerJoin('ticket as t', 't.id', 'l.ticket_id')
    .selectAll('l')
    .where('t.draw_id', '=', drawId)
    .execute();
  const tickets = await db.selectFrom('ticket').select('id').where('draw_id', '=', drawId).execute();

  const ticketPrizes = new Map<string, bigint>(tickets.map((t) => [t.id, 0n]));
  const linePrizes = lines.map((line) => {
    const prize = linePrize(soldLineFromRow(line), results, settings);
    ticketPrizes.set(line.ticket_id, (ticketPrizes.get(line.ticket_id) ?? 0n) + prize);
    return { ticketId: line.ticket_id, lineIndex: line.line_index, prize };
  });
  let totalPayout = 0n;
  let winningTickets = 0;
  for (const prize of ticketPrizes.values()) {
    totalPayout += prize;
    if (prize > 0n) winningTickets++;
  }
  return { results, tickets: ticketPrizes.size, winningTickets, totalPayout, linePrizes, ticketPrizes };
}

async function anyTicketPaid(db: Kysely<Database>, drawId: string): Promise<boolean> {
  const row = await db.selectFrom('ticket').select('id').where('draw_id', '=', drawId).where('paid_at', 'is not', null).limit(1).executeTakeFirst();
  return row !== undefined;
}

function checkResultsInput(raw: readonly number[], settings: RulesSettings): DrawResults {
  const valid = validateResults(raw, settings);
  if (!valid.ok) throw apiError(valid.error);
  return valid.value;
}

async function decideTransition(db: Kysely<Database>, draw: DrawRow) {
  const clock = await readClock(db);
  const event = draw.status === 'RESULTS_ENTERED' ? 'CORRECT_RESULTS' : 'ENTER_RESULTS';
  const next = nextDrawState({ status: draw.status, schedule: scheduleFromDraw(draw), now: clock.ms, anyTicketPaid: await anyTicketPaid(db, draw.id) }, event);
  if (!next.ok) throw apiError(next.error);
  return { next: next.value, clock };
}

/** The confirmation step (A6): what entering these results would pay. Changes nothing. */
export async function previewResults(db: Kysely<Database>, drawId: string, raw: readonly number[], settings: RulesSettings): Promise<PrizeSummary> {
  const results = checkResultsInput(raw, settings);
  const draw = await db.selectFrom('draw').selectAll().where('id', '=', drawId).executeTakeFirst();
  if (!draw) throw apiError('NOT_FOUND');
  await decideTransition(db, draw);
  const { linePrizes: _l, ticketPrizes: _t, ...summary } = await computePrizes(db, drawId, results, settings);
  return summary;
}

/**
 * Enters or corrects the results in ONE transaction (C-2, C-5): lock the draw FOR UPDATE (no payment,
 * which takes it FOR SHARE, can interleave), check with rules-core nextDrawState (a correction is
 * refused once any ticket is paid), compute every prize from the line snapshots, store line and
 * ticket prizes, and update the draw.
 */
export async function enterResults(db: Kysely<Database>, drawId: string, raw: readonly number[], settings: RulesSettings) {
  const results = checkResultsInput(raw, settings);
  const summary = await db.transaction().execute(async (trx) => {
    const draw = await lockDraw(trx, drawId, 'update');
    const { next, clock } = await decideTransition(trx, draw);
    const computed = await computePrizes(trx, drawId, results, settings);
    await storePrizes(trx, computed);
    const at = sql<Date>`${clock.text}::timestamptz`;
    await trx
      .updateTable('draw')
      .set({
        status: next.status,
        result_1: results[0],
        result_2: results[1],
        result_3: results[2],
        results_entered_at: at,
        ...(next.path.includes('CLOSED') ? { closed_at: at } : {}),
      })
      .where('id', '=', drawId)
      .execute();
    const { linePrizes: _l, ticketPrizes: _t, ...rest } = computed;
    return rest;
  });
  return { summary, draw: await getDraw(db, drawId) };
}

async function storePrizes(trx: Transaction<Database>, computed: ComputedPrizes): Promise<void> {
  const BATCH = 1000;
  for (let i = 0; i < computed.linePrizes.length; i += BATCH) {
    const batch = computed.linePrizes.slice(i, i + BATCH);
    await sql`
      UPDATE ticket_line AS l SET prize = v.prize
      FROM unnest(${batch.map((p) => p.ticketId)}::uuid[], ${batch.map((p) => p.lineIndex)}::smallint[], ${batch.map((p) => p.prize.toString())}::bigint[])
        AS v(ticket_id, line_index, prize)
      WHERE l.ticket_id = v.ticket_id AND l.line_index = v.line_index`.execute(trx);
  }
  const tickets = [...computed.ticketPrizes.entries()];
  for (let i = 0; i < tickets.length; i += BATCH) {
    const batch = tickets.slice(i, i + BATCH);
    await sql`
      UPDATE ticket AS t SET prize = v.prize
      FROM unnest(${batch.map(([id]) => id)}::uuid[], ${batch.map(([, prize]) => prize.toString())}::bigint[]) AS v(id, prize)
      WHERE t.id = v.id`.execute(trx);
  }
}
