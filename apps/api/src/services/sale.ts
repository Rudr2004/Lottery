import { randomInt } from 'node:crypto';
import {
  canSell,
  checkLimits,
  effectiveLimit,
  limitKeys,
  sellLine,
  validateTicket,
  type BetLineInput,
  type CounterState,
  type RulesSettings,
} from '@lottery/rules-core';
import { sql, type Kysely } from 'kysely';
import { readClock } from '../db/clock';
import { payoutTableFromDraw, scheduleFromDraw, snapshotColumns } from '../db/mappers';
import type { Database } from '../db/schema';
import { apiError, isConstraintViolation } from '../http/errors';
import type { SaleInput } from '../http/schemas';
import type { SessionUser } from './auth';
import { generateTicketCode, ticketViews, type TicketView } from './tickets';

export interface SaleResult {
  readonly ticket: TicketView;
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

  // A retry of a sale that already committed returns the same ticket.
  const existing = await findByIdempotencyKey(db, input.idempotencyKey, seller.id, settings);
  if (existing) return { ticket: existing, replayed: true };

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

  for (let attempt = 1; ; attempt++) {
    try {
      const ticketId = await db.transaction().execute(async (trx) => {
        // 1. Draw row, shared lock.
        const draw = await trx.selectFrom('draw').selectAll().where('id', '=', input.drawId).forShare().executeTakeFirst();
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
            idempotency_key: input.idempotencyKey,
            total_stake: ticketTotal,
            sold_at: sql<Date>`${clock.text}::timestamptz`,
            // Prints use the seller's language at the sale, for the original and every copy.
            language: seller.language,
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
      });

      const [ticket] = await ticketViews(db, [ticketId], settings);
      return { ticket: ticket!, replayed: false };
    } catch (error) {
      // A concurrent request with the same idempotency key committed first: return its ticket.
      if (isConstraintViolation(error, 'ticket_idempotency_key_unique')) {
        const ticket = await findByIdempotencyKey(db, input.idempotencyKey, seller.id, settings);
        if (ticket) return { ticket, replayed: true };
        throw apiError('INVALID_REQUEST', { issues: ['idempotencyKey'] });
      }
      // A random ticket code collided (astronomically rare): try again with a new code.
      if (isConstraintViolation(error, 'ticket_code_unique') && attempt < 3) continue;
      throw error;
    }
  }
}

async function findByIdempotencyKey(db: Kysely<Database>, key: string, sellerId: string, settings: RulesSettings): Promise<TicketView | null> {
  const row = await db.selectFrom('ticket').select(['id', 'seller_id']).where('idempotency_key', '=', key).executeTakeFirst();
  if (!row) return null;
  // A key belongs to the seller who used it first; anyone else reusing it gets an error, not their ticket.
  if (row.seller_id !== sellerId) throw apiError('INVALID_REQUEST', { issues: ['idempotencyKey'] });
  const [ticket] = await ticketViews(db, [row.id], settings);
  return ticket ?? null;
}
