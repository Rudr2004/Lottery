import { BET_TYPES, linePrize, nextDrawState, validateResults, type BetType, type DrawResults, type RulesSettings } from '@lottery/rules-core';
import { sql, type Kysely, type Transaction } from 'kysely';
import { readClock } from '../db/clock';
import { scheduleFromDraw, soldLineFromRow } from '../db/mappers';
import type { Database, DrawRow } from '../db/schema';
import { apiError } from '../http/errors';
import { getDraw, lockDraw } from './draws';

/** The bets on one combination (a number, a pair, a triple) of one bet type, and what they win on these results. */
export interface BetGroup {
  readonly numbers: readonly number[];
  readonly lines: number;
  readonly stake: bigint;
  readonly prize: bigint;
}

/** Sales and prizes of one bet type, with its bets grouped by combination: winners first, then by stake. */
export interface BetTypeSummary {
  readonly lines: number;
  readonly winningLines: number;
  readonly sales: bigint;
  readonly prizes: bigint;
  readonly bets: readonly BetGroup[];
}

export interface PrizeSummary {
  readonly results: DrawResults;
  readonly tickets: number;
  readonly winningTickets: number;
  readonly totalPayout: bigint;
  /** Every stake sold in the draw. */
  readonly totalSales: bigint;
  /** totalSales − totalPayout: positive is the house's profit on these results, negative its loss. */
  readonly net: bigint;
  readonly byType: Readonly<Record<BetType, BetTypeSummary>>;
}

interface ComputedPrizes extends PrizeSummary {
  readonly linePrizes: { ticketId: string; lineIndex: number; prize: bigint }[];
  readonly ticketPrizes: Map<string, bigint>;
}

/** Groups the sold lines by bet type and combination; totals per type. */
function summarizeByType(lines: readonly { betType: BetType; numbers: readonly number[]; stake: bigint; prize: bigint }[]): Record<BetType, BetTypeSummary> {
  const byType = {} as Record<BetType, BetTypeSummary>;
  for (const betType of BET_TYPES) {
    const groups = new Map<string, { numbers: number[]; lines: number; stake: bigint; prize: bigint }>();
    let count = 0;
    let winningLines = 0;
    let sales = 0n;
    let prizes = 0n;
    for (const line of lines) {
      if (line.betType !== betType) continue;
      count++;
      sales += line.stake;
      prizes += line.prize;
      if (line.prize > 0n) winningLines++;
      // Pairs and triples are stored sorted (rules-core normalizes them), so the key is stable.
      const key = line.numbers.join('-');
      const group = groups.get(key) ?? { numbers: [...line.numbers], lines: 0, stake: 0n, prize: 0n };
      group.lines++;
      group.stake += line.stake;
      group.prize += line.prize;
      groups.set(key, group);
    }
    const bets = [...groups.values()].sort((a, b) => (b.prize > a.prize ? 1 : b.prize < a.prize ? -1 : b.stake > a.stake ? 1 : b.stake < a.stake ? -1 : a.numbers.join('-').localeCompare(b.numbers.join('-'))));
    byType[betType] = { lines: count, winningLines, sales, prizes, bets };
  }
  return byType;
}

/** Every line's prize from its payout snapshot (rules-core linePrize); ticket prize = sum of its lines. */
async function computePrizes(db: Kysely<Database>, drawId: string, results: DrawResults, settings: RulesSettings): Promise<ComputedPrizes> {
  const lines = await db
    .selectFrom('ticket_line as l')
    .innerJoin('ticket as t', 't.id', 'l.ticket_id')
    .selectAll('l')
    .select('t.cancelled_at')
    .where('t.draw_id', '=', drawId)
    .execute();
  const tickets = await db.selectFrom('ticket').select(['id', 'cancelled_at']).where('draw_id', '=', drawId).execute();

  // A cancelled ticket (C-10) wins nothing and is not a sale: its lines are stored with prize 0.
  const ticketPrizes = new Map<string, bigint>(tickets.map((t) => [t.id, 0n]));
  const priced: { betType: BetType; numbers: readonly number[]; stake: bigint; prize: bigint }[] = [];
  const linePrizes = lines.map(({ cancelled_at: cancelledAt, ...line }) => {
    if (cancelledAt) return { ticketId: line.ticket_id, lineIndex: line.line_index, prize: 0n };
    const prize = linePrize(soldLineFromRow(line), results, settings);
    ticketPrizes.set(line.ticket_id, (ticketPrizes.get(line.ticket_id) ?? 0n) + prize);
    priced.push({ betType: line.bet_type, numbers: line.numbers, stake: line.stake, prize });
    return { ticketId: line.ticket_id, lineIndex: line.line_index, prize };
  });
  let totalPayout = 0n;
  let winningTickets = 0;
  let liveTickets = 0;
  for (const t of tickets) {
    if (t.cancelled_at) continue;
    const prize = ticketPrizes.get(t.id) ?? 0n;
    liveTickets++;
    totalPayout += prize;
    if (prize > 0n) winningTickets++;
  }
  const totalSales = priced.reduce((sum, line) => sum + line.stake, 0n);
  return {
    results,
    tickets: liveTickets,
    winningTickets,
    totalPayout,
    totalSales,
    net: totalSales - totalPayout,
    byType: summarizeByType(priced),
    linePrizes,
    ticketPrizes,
  };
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
 * The same summary for the results already entered (sales, prizes, profit or loss, bets by type), so
 * the results screen keeps it after confirming. Null while the draw has no results. Read only.
 */
export async function resultsSummary(db: Kysely<Database>, drawId: string, settings: RulesSettings): Promise<PrizeSummary | null> {
  const draw = await getDraw(db, drawId);
  if (!draw.results) return null;
  const { linePrizes: _l, ticketPrizes: _t, ...summary } = await computePrizes(db, drawId, draw.results, settings);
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
