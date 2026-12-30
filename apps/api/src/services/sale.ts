import { createHash, randomInt } from 'node:crypto';
import {
  canSell,
  checkLimits,
  commissionFor,
  effectiveLimit,
  limitKeys,
  sellLine,
  validateTicket,
  type BetLineInput,
  type CounterState,
  type RulesSettings,
} from '@lottery/rules-core';
import { sql, type Kysely, type Transaction } from 'kysely';
import { readClock } from '../db/clock';
import { payoutTableFromDraw, scheduleFromDraw, snapshotColumns } from '../db/mappers';
import type { Database } from '../db/schema';
import { apiError, isConstraintViolation } from '../http/errors';
import type { SaleInput } from '../http/schemas';
import type { SessionUser } from './auth';
import { generateTicketCode, ticketViews, type TicketView } from './tickets';

export interface SaleResult {
  /** The ticket on the request's draw. */
  readonly ticket: TicketView;
  /** Every ticket of the sale: just `ticket`, or one per draw when sold on several lotteries. */
  readonly tickets: readonly TicketView[];
  /** True when this request was a retry of a sale that already succeeded (same idempotency key). */
  readonly replayed: boolean;
}

/**
 * Sells a ticket in ONE PostgreSQL transaction. Lock order (RULES C-8):
 *
 *   1. draw row FOR SHARE (an early close, FOR UPDATE, waits for us or we wait for it)
 *   2. create missing limit-counter rows (INSERT … ON CONFLICT DO NOTHING, in key order)
 *   3. draw-total counter FOR UPDATE
 *   4. every key counter FOR UPDATE, one at a time, in rules-core key order (no deadlocks)
 *   5. read clock_timestamp(): the time AFTER waiting for locks (C-1)
 *   6. rules-core decides: canSell(draw, clock) and checkLimits(…)
 *   7. increment counters, insert ticket (sold_at = that same clock value) and lines
 *
 * Any failure rolls the whole transaction back. The seller and branch always come from the session.
 */
export async function sellTicket(db: Kysely<Database>, seller: SessionUser, input: SaleInput, settings: RulesSettings): Promise<SaleResult> {
  if (seller.role !== 'SELLER' || !seller.branch) throw apiError('FORBIDDEN');
  const branchId = seller.branch.id;

  // A retry of a sale that already committed returns the same ticket(s).
  const existing = await findByIdempotencyKey(db, input.idempotencyKey, seller.id, settings);
  if (existing) return { ...existing, replayed: true };

  const lineInputs: BetLineInput[] = input.lines.map((l) => ({ betType: l.betType, numbers: l.numbers, stake: l.stake }));
  const validated = validateTicket(lineInputs, settings);
  if (!validated.ok) {
    const error = validated.error;
    switch (error.code) {
      case 'EMPTY_TICKET':
        throw apiError('EMPTY_TICKET');
      case 'TOO_MANY_LINES':
        throw apiError('TOO_MANY_LINES', { max: error.max });
      case 'INVALID_LINES': {
        // Report the first code as the error, and every failing line with its own code.
        const first = error.lines[0]!.code;
        throw apiError(first, { lines: error.lines });
      }
    }
  }
  const lines = validated.value;
  const demands = limitKeys(lines);

  // Several lotteries on one ticket (C-11): the same lines on every draw, one ticket per draw, all in
  // this one transaction and sharing a group id. Draws are processed in id order, so two such sales
  // always take their locks in the same order. The first draw's ticket keeps the request's key.
  const drawIds = [...new Set([input.drawId, ...(input.alsoDrawIds ?? [])])];
  const groupId = drawIds.length > 1 ? input.idempotencyKey : null;
  const keyFor = (drawId: string) => (drawId === input.drawId ? input.idempotencyKey : derivedKey(input.idempotencyKey, drawId));

  for (let attempt = 1; ; attempt++) {
    try {
      const ticketIds = await db.transaction().execute(async (trx) => {
        // The seller's commission rate now: each ticket keeps the amount it earned at the sale.
        const { commission_bp: commissionBp } = await trx.selectFrom('app_user').select('commission_bp').where('id', '=', seller.id).executeTakeFirstOrThrow();
        const ids = new Map<string, string>();
        for (const drawId of [...drawIds].sort()) {
          ids.set(drawId, await sellOnDraw(trx, { drawId, idempotencyKey: keyFor(drawId), groupId, commissionBp }));
        }
        return drawIds.map((id) => ids.get(id)!);
      });

      const tickets = await ticketViews(db, ticketIds, settings);
      return { ticket: tickets[0]!, tickets, replayed: false };
    } catch (error) {
      // A concurrent request with the same idempotency key committed first: return its ticket.
      if (isConstraintViolation(error, 'ticket_idempotency_key_unique')) {
        const replay = await findByIdempotencyKey(db, input.idempotencyKey, seller.id, settings);
        if (replay) return { ...replay, replayed: true };
        throw apiError('INVALID_REQUEST', { issues: ['idempotencyKey'] });
      }
      // A random ticket code collided (astronomically rare): try again with a new code.
      if (isConstraintViolation(error, 'ticket_code_unique') && attempt < 3) continue;
      throw error;
    }
  }

  /** Steps 1–7 for one draw, inside the sale's transaction. Returns the new ticket's id. */
  async function sellOnDraw(trx: Transaction<Database>, t: { drawId: string; idempotencyKey: string; groupId: string | null; commissionBp: number }): Promise<string> {
    // 1. Draw row, shared lock.
    const draw = await trx.selectFrom('draw').selectAll().where('id', '=', t.drawId).forShare().executeTakeFirst();
    if (!draw) throw apiError('NOT_FOUND');

    // 2. Missing counters, created with the bet type's default limit.
    const defaults = { SINGLE: draw.default_limit_single, PAIR: draw.default_limit_pair, TRIPLE: draw.default_limit_triple };
    await trx
      .insertInto('limit_counter')
      .values(
        demands.map((d) => ({
          draw_id: draw.id,
          key_id: d.key.id,
          bet_type: d.key.betType,
          numbers: [...d.key.numbers],
          limit_amount: effectiveLimit(d.key.betType, defaults),
        })),
      )
      .onConflict((oc) => oc.doNothing())
      .execute();

    // 3. Draw-total counter.
    const total = await trx.selectFrom('draw_total_counter').select(['limit_amount', 'consumed']).where('draw_id', '=', draw.id).forUpdate().executeTakeFirstOrThrow();

    // 4. Key counters, one at a time, in rules-core key order.
    const keyCounters = new Map<string, CounterState>();
    for (const d of demands) {
      const row = await trx
        .selectFrom('limit_counter')
        .select(['limit_amount', 'consumed'])
        .where('draw_id', '=', draw.id)
        .where('key_id', '=', d.key.id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      keyCounters.set(d.key.id, { limit: row.limit_amount, consumed: row.consumed });
    }

    // 5. The real time now, after any lock waits.
    const clock = await readClock(trx);

    // 6. rules-core decides.
    const sellable = canSell({ status: draw.status, schedule: scheduleFromDraw(draw) }, clock.ms);
    if (!sellable.ok) throw apiError(sellable.error);

    const limits = checkLimits({ demands, keyCounters, drawCounter: { limit: total.limit_amount, consumed: total.consumed } });
    if (!limits.ok) {
      const { lineFailures, drawFailure } = limits.error;
      if (lineFailures.length > 0) {
        throw apiError('LIMIT_EXCEEDED', {
          lines: lineFailures.map((f) => ({ lineIndex: f.lineIndex, keyId: f.keyId, available: f.available })),
          ...(drawFailure ? { drawAvailable: drawFailure.available } : {}),
        });
      }
      throw apiError('DRAW_LIMIT_EXCEEDED', { available: drawFailure!.available });
    }

    // 7. Write.
    const ticketTotal = demands.reduce((sum, d) => sum + d.amount, 0n);
    await trx
      .updateTable('draw_total_counter')
      .set((eb) => ({ consumed: eb('consumed', '+', ticketTotal) }))
      .where('draw_id', '=', draw.id)
      .execute();
    for (const d of demands) {
      await trx
        .updateTable('limit_counter')
        .set((eb) => ({ consumed: eb('consumed', '+', d.amount) }))
        .where('draw_id', '=', draw.id)
        .where('key_id', '=', d.key.id)
        .execute();
    }

    const ticket = await trx
      .insertInto('ticket')
      .values({
        code: generateTicketCode(randomInt),
        draw_id: draw.id,
        seller_id: seller.id,
        branch_id: branchId,
        idempotency_key: t.idempotencyKey,
        total_stake: ticketTotal,
        sold_at: sql<Date>`${clock.text}::timestamptz`,
        // Prints use the seller's language at the sale, for the original and every copy.
        language: seller.language,
        commission: commissionFor(ticketTotal, t.commissionBp),
        group_id: t.groupId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    const payouts = payoutTableFromDraw(draw);
    const keyIdByLine = new Map<number, string>();
    for (const d of demands) for (const i of d.lineIndexes) keyIdByLine.set(i, d.key.id);
    await trx
      .insertInto('ticket_line')
      .values(
        lines.map((line, lineIndex) => ({
          ticket_id: ticket.id,
          line_index: lineIndex,
          bet_type: line.betType,
          numbers: [...line.numbers],
          limit_key_id: keyIdByLine.get(lineIndex)!,
          stake: line.stake,
          ...snapshotColumns(sellLine(line, payouts)),
        })),
      )
      .execute();
    return ticket.id;
  }
}

/** The idempotency key of a group's ticket on another draw: a UUID derived from the request's key and the draw. */
function derivedKey(key: string, drawId: string): string {
  const hex = createHash('sha256').update(`${key}|${drawId}`).digest('hex');
  // Shaped as a version-4-style UUID so it fits the uuid column; deterministic, so a retry finds it.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** A retry of a committed sale: its ticket (the first draw's) and every ticket of its group, in sale order. */
async function findByIdempotencyKey(db: Kysely<Database>, key: string, sellerId: string, settings: RulesSettings): Promise<{ ticket: TicketView; tickets: TicketView[] } | null> {
  const row = await db.selectFrom('ticket').select(['id', 'seller_id', 'group_id']).where('idempotency_key', '=', key).executeTakeFirst();
  if (!row) return null;
  // A key belongs to the seller who used it first; anyone else reusing it gets an error, not their ticket.
  if (row.seller_id !== sellerId) throw apiError('INVALID_REQUEST', { issues: ['idempotencyKey'] });
  const others = row.group_id
    ? await db.selectFrom('ticket').select('id').where('group_id', '=', row.group_id).where('id', '<>', row.id).orderBy('sold_at').orderBy('code').execute()
    : [];
  const tickets = await ticketViews(db, [row.id, ...others.map((o) => o.id)], settings);
  return tickets[0] ? { ticket: tickets[0], tickets } : null;
}
