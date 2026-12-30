import { canPay, type RulesSettings } from '@lottery/rules-core';
import { sql, type Kysely } from 'kysely';
import type { Database } from '../db/schema';
import { apiError } from '../http/errors';
import type { SessionUser } from './auth';
import { lockDraw } from './draws';
import { isTicketCode, normalizeTicketCode, ticketViews, type TicketView } from './tickets';

/**
 * Marks a winning ticket paid, at most once (Y-2, I-5, C-2). Lock order: draw FOR SHARE first (a
 * results correction holds it FOR UPDATE), then rules-core canPay on a fresh read, then the
 * conditional UPDATE … WHERE paid_at IS NULL AND prize > 0. If that updates no row, someone else
 * paid it first.
 */
export async function payTicket(db: Kysely<Database>, payer: SessionUser, rawCode: string, settings: RulesSettings): Promise<TicketView> {
  const code = normalizeTicketCode(rawCode);
  if (!isTicketCode(code)) throw apiError('TICKET_NOT_FOUND');
  const found = await db.selectFrom('ticket').select(['id', 'draw_id']).where('code', '=', code).executeTakeFirst();
  if (!found) throw apiError('TICKET_NOT_FOUND');

  await db.transaction().execute(async (trx) => {
    const draw = await lockDraw(trx, found.draw_id, 'share');
    const ticket = await trx
      .selectFrom('ticket as t')
      .leftJoin('app_user as p', 'p.id', 't.paid_by')
      .select(['t.prize', 't.paid_at', 't.paid_by', 't.cancelled_at', 'p.display_name as paid_by_name'])
      .where('t.id', '=', found.id)
      .executeTakeFirstOrThrow();
    // A cancelled ticket (C-10) is void: it never pays, whatever its numbers.
    if (ticket.cancelled_at) throw apiError('TICKET_CANCELLED');

    const decision = canPay({
      drawStatus: draw.status,
      prize: ticket.prize ?? 0n,
      payment: ticket.paid_at && ticket.paid_by ? { paidBy: ticket.paid_by, paidAt: ticket.paid_at.getTime() } : null,
    });
    if (!decision.ok) {
      const error = decision.error;
      if (error.code === 'ALREADY_PAID') {
        throw apiError('ALREADY_PAID', { paidBy: { id: error.paidBy, displayName: ticket.paid_by_name }, paidAt: ticket.paid_at });
      }
      throw apiError(error.code);
    }

    const updated = await trx
      .updateTable('ticket')
      .set({ paid_at: sql<Date>`clock_timestamp()`, paid_by: payer.id })
      .where('id', '=', found.id)
      .where('paid_at', 'is', null)
      .where('prize', '>', 0n)
      .executeTakeFirst();
    if (updated.numUpdatedRows !== 1n) {
      // A concurrent payment committed between our read and our UPDATE. A new statement (READ
      // COMMITTED) sees it, so the cashier is still told who paid and when.
      const winner = await trx
        .selectFrom('ticket as t')
        .leftJoin('app_user as p', 'p.id', 't.paid_by')
        .select(['t.paid_at', 't.paid_by', 'p.display_name as paid_by_name'])
        .where('t.id', '=', found.id)
        .executeTakeFirstOrThrow();
      throw apiError('ALREADY_PAID', { paidBy: { id: winner.paid_by, displayName: winner.paid_by_name }, paidAt: winner.paid_at });
    }
  });

  const [view] = await ticketViews(db, [found.id], settings);
  return view!;
}
