import { canCancel, limitKeys, type BetLine, type RulesSettings } from '@lottery/rules-core';
import { sql, type Kysely } from 'kysely';
import { readClock } from '../db/clock';
import { scheduleFromDraw } from '../db/mappers';
import type { Database } from '../db/schema';
import { apiError } from '../http/errors';
import type { SessionUser } from './auth';
import { isTicketCode, normalizeTicketCode, ticketViews, type TicketView } from './tickets';

/**
 * Cancels a ticket (C-10) and gives its stake back to the limits, in ONE transaction, with the
 * sale's lock order (C-8): draw FOR SHARE, ticket FOR UPDATE, draw-total counter FOR UPDATE, key
 * counters FOR UPDATE in rules-core key order, then the clock, then rules-core decides.
 *
 * A seller: their own ticket, within 10 minutes of the sale. A manager: their team's tickets. An
 * admin: any ticket. All of them only while the draw is still selling, and never a paid ticket.
 * The ticket stays in the database (marked cancelled, with who, when and why) for the audit trail.
 */
export async function cancelTicket(db: Kysely<Database>, user: SessionUser, rawCode: string, reason: string | null, settings: RulesSettings): Promise<TicketView> {
  const code = normalizeTicketCode(rawCode);
  if (!isTicketCode(code)) throw apiError('TICKET_NOT_FOUND');
  const found = await db.selectFrom('ticket').select(['id', 'draw_id']).where('code', '=', code).executeTakeFirst();
  if (!found) throw apiError('TICKET_NOT_FOUND');

  await db.transaction().execute(async (trx) => {
    const draw = await trx.selectFrom('draw').selectAll().where('id', '=', found.draw_id).forShare().executeTakeFirstOrThrow();
    const ticket = await trx
      .selectFrom('ticket as t')
      .innerJoin('app_user as s', 's.id', 't.seller_id')
      .select(['t.id', 't.seller_id', 't.sold_at', 't.paid_at', 't.cancelled_at', 't.total_stake', 's.manager_id'])
      .where('t.id', '=', found.id)
      .forUpdate('t')
      .executeTakeFirstOrThrow();
    const lines = await trx.selectFrom('ticket_line').select(['bet_type', 'numbers', 'stake']).where('ticket_id', '=', ticket.id).orderBy('line_index').execute();
    // Stored lines were validated at the sale, so they are well-formed bet lines.
    const demands = limitKeys(lines.map((l) => ({ betType: l.bet_type, numbers: l.numbers, stake: l.stake }) as unknown as BetLine));

    await trx.selectFrom('draw_total_counter').select('consumed').where('draw_id', '=', draw.id).forUpdate().executeTakeFirstOrThrow();
    for (const d of demands) {
      await trx.selectFrom('limit_counter').select('consumed').where('draw_id', '=', draw.id).where('key_id', '=', d.key.id).forUpdate().executeTakeFirstOrThrow();
    }

    const clock = await readClock(trx);
    const actor = user.role;
    const decision = canCancel({
      actor,
      inScope: actor === 'SELLER' ? ticket.seller_id === user.id : actor === 'MANAGER' ? ticket.manager_id === user.id : true,
      soldAt: ticket.sold_at.getTime(),
      now: clock.ms,
      paid: ticket.paid_at !== null,
      cancelled: ticket.cancelled_at !== null,
      draw: { status: draw.status, schedule: scheduleFromDraw(draw), closed: draw.closed_at !== null },
    });
    if (!decision.ok) throw apiError(decision.error);

    await trx
      .updateTable('draw_total_counter')
      .set((eb) => ({ consumed: eb('consumed', '-', ticket.total_stake) }))
      .where('draw_id', '=', draw.id)
      .execute();
    for (const d of demands) {
      await trx
        .updateTable('limit_counter')
        .set((eb) => ({ consumed: eb('consumed', '-', d.amount) }))
        .where('draw_id', '=', draw.id)
        .where('key_id', '=', d.key.id)
        .execute();
    }
    await trx
      .updateTable('ticket')
      .set({ cancelled_at: sql<Date>`${clock.text}::timestamptz`, cancelled_by: user.id, cancel_reason: reason })
      .where('id', '=', ticket.id)
      .execute();
  });

  const [view] = await ticketViews(db, [found.id], settings);
  return view!;
}
