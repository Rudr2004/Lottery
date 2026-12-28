import type { RulesSettings } from '@lottery/rules-core';
import { sql, type Kysely } from 'kysely';
import type { Database } from '../db/schema';
import { apiError } from '../http/errors';
import type { SessionUser } from './auth';
import { ticketByCode, type TicketView } from './tickets';

export interface PrintView {
  readonly id: string;
  /** false only for the first print of the ticket (the original); every reprint is a copy. */
  readonly isCopy: boolean;
  readonly printedAt: Date;
  readonly printedBy: { readonly id: string; readonly displayName: string };
}

/** Who may print a ticket: its own seller or an admin (the database checks this too). */
function assertMayPrint(user: SessionUser, ticket: TicketView): void {
  if (user.role !== 'ADMIN' && ticket.seller.id !== user.id) throw apiError('FORBIDDEN');
}

/**
 * Records a print of the ticket and returns what to put on paper. The first print is the original;
 * any later one (by anyone allowed) is a copy. Two prints at the same moment cannot both be
 * originals: the unique index `ticket_print_one_original` lets one win and the other becomes a copy.
 *
 * No row locks: inserting a print reads the ticket but changes nothing a sale, payment or results
 * entry locks, so the lock order (C-8) is unaffected.
 */
export async function printTicket(db: Kysely<Database>, user: SessionUser, rawCode: string, settings: RulesSettings): Promise<{ ticket: TicketView; print: PrintView }> {
  const ticket = await ticketByCode(db, rawCode, settings);
  assertMayPrint(user, ticket);

  const original = await sql<{ id: string; printed_at: Date }>`
    INSERT INTO ticket_print (ticket_id, printed_by, is_copy) VALUES (${ticket.id}, ${user.id}, false)
    ON CONFLICT (ticket_id) WHERE NOT is_copy DO NOTHING
    RETURNING id, printed_at`.execute(db);
  const row =
    original.rows[0] ??
    (await db.insertInto('ticket_print').values({ ticket_id: ticket.id, printed_by: user.id, is_copy: true }).returning(['id', 'printed_at']).executeTakeFirstOrThrow());

  return {
    ticket: { ...ticket, printed: true },
    print: { id: row.id, isCopy: original.rows.length === 0, printedAt: row.printed_at, printedBy: { id: user.id, displayName: user.displayName } },
  };
}

/** Every print of a ticket, oldest first (admins: who printed it and when, original or copy). */
export async function ticketPrints(db: Kysely<Database>, rawCode: string, settings: RulesSettings): Promise<{ ticket: TicketView; prints: PrintView[] }> {
  const ticket = await ticketByCode(db, rawCode, settings);
  const rows = await db
    .selectFrom('ticket_print as p')
    .innerJoin('app_user as u', 'u.id', 'p.printed_by')
    .select(['p.id', 'p.is_copy', 'p.printed_at', 'u.id as user_id', 'u.display_name'])
    .where('p.ticket_id', '=', ticket.id)
    .orderBy('p.printed_at')
    .orderBy('p.is_copy')
    .execute();
  return {
    ticket,
    prints: rows.map((r) => ({ id: r.id, isCopy: r.is_copy, printedAt: r.printed_at, printedBy: { id: r.user_id, displayName: r.display_name } })),
  };
}
