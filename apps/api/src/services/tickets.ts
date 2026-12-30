import { potentialWinnings, type PotentialWinnings, type RulesSettings } from '@lottery/rules-core';
import type { Kysely } from 'kysely';
import { resultsFromDraw, soldLineFromRow } from '../db/mappers';
import type { Database } from '../db/schema';
import { apiError } from '../http/errors';

export interface TicketLineView {
  readonly lineIndex: number;
  readonly betType: 'SINGLE' | 'PAIR' | 'TRIPLE';
  readonly numbers: readonly number[];
  readonly stake: bigint;
  readonly potential: PotentialWinnings;
  /** NULL until results are entered. */
  readonly prize: bigint | null;
}

export interface TicketView {
  readonly id: string;
  readonly code: string;
  readonly draw: {
    readonly id: string;
    readonly lotteryName: string;
    readonly status: string;
    readonly cutoffAt: Date;
    readonly drawAt: Date;
    readonly results: readonly [number, number, number] | null;
  };
  readonly branch: { readonly id: string; readonly code: string; readonly name: string };
  readonly seller: { readonly id: string; readonly displayName: string };
  readonly soldAt: Date;
  readonly totalStake: bigint;
  readonly prize: bigint | null;
  readonly payment: { readonly paidAt: Date; readonly paidBy: { readonly id: string; readonly displayName: string } } | null;
  readonly lines: readonly TicketLineView[];
  /** The language every print of this ticket uses: the seller's language at the sale. */
  readonly language: 'es' | 'en';
  /** Whether the original has been printed (the next print is then a copy). */
  readonly printed: boolean;
  /** The seller's commission on this ticket, fixed at the sale. */
  readonly commission: bigint;
  /** C-10: when, by whom and why it was cancelled; null while it stands. */
  readonly cancellation: { readonly at: Date; readonly by: { readonly id: string; readonly displayName: string }; readonly reason: string | null } | null;
  /** C-11: sold together with tickets on other draws: every ticket of the group (this one included), in sale order. */
  readonly group: { readonly id: string; readonly tickets: readonly { readonly code: string; readonly lotteryName: string; readonly drawAt: Date }[] } | null;
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Ticket codes as typed by a person: case-insensitive, spaces/dashes ignored, O→0 and I/L→1 (Crockford). */
export function normalizeTicketCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

export function isTicketCode(code: string): boolean {
  return code.length === 10 && [...code].every((c) => CROCKFORD.includes(c));
}

function ticketQuery(db: Kysely<Database>) {
  return db
    .selectFrom('ticket as t')
    .innerJoin('draw as d', 'd.id', 't.draw_id')
    .innerJoin('lottery as l', 'l.id', 'd.lottery_id')
    .innerJoin('branch as b', 'b.id', 't.branch_id')
    .innerJoin('app_user as s', 's.id', 't.seller_id')
    .leftJoin('app_user as p', 'p.id', 't.paid_by')
    .leftJoin('app_user as c', 'c.id', 't.cancelled_by')
    .select([
      't.id',
      't.code',
      't.sold_at',
      't.total_stake',
      't.prize',
      't.paid_at',
      't.paid_by',
      't.language',
      't.commission',
      't.group_id',
      't.cancelled_at',
      't.cancelled_by',
      't.cancel_reason',
      'c.display_name as cancelled_by_name',
      'p.display_name as paid_by_name',
      'd.id as draw_id',
      'd.status as draw_status',
      'd.cutoff_at',
      'd.draw_at',
      'd.result_1',
      'd.result_2',
      'd.result_3',
      'l.name as lottery_name',
      'b.id as branch_id',
      'b.code as branch_code',
      'b.name as branch_name',
      's.id as seller_id',
      's.display_name as seller_name',
    ])
    .select((eb) => eb.exists(eb.selectFrom('ticket_print as tp').select('tp.id').whereRef('tp.ticket_id', '=', 't.id')).as('printed'));
}

/** Full views of the given tickets (in the given order), with lines and potential winnings. */
export async function ticketViews(db: Kysely<Database>, ids: readonly string[], settings: RulesSettings): Promise<TicketView[]> {
  if (ids.length === 0) return [];
  const rows = await ticketQuery(db).where('t.id', 'in', ids).execute();
  const lines = await db.selectFrom('ticket_line').selectAll().where('ticket_id', 'in', ids).orderBy('ticket_id').orderBy('line_index').execute();
  const linesByTicket = new Map<string, TicketLineView[]>();
  for (const line of lines) {
    const sold = soldLineFromRow(line);
    const list = linesByTicket.get(line.ticket_id) ?? [];
    list.push({ lineIndex: line.line_index, betType: line.bet_type, numbers: line.numbers, stake: line.stake, potential: potentialWinnings(sold, settings), prize: line.prize });
    linesByTicket.set(line.ticket_id, list);
  }
  // Every ticket of the groups these tickets belong to (several lotteries sold together).
  const groupIds = [...new Set(rows.flatMap((r) => (r.group_id ? [r.group_id] : [])))];
  const groupRows = groupIds.length
    ? await db
        .selectFrom('ticket as t')
        .innerJoin('draw as d', 'd.id', 't.draw_id')
        .innerJoin('lottery as l', 'l.id', 'd.lottery_id')
        .select(['t.code', 't.group_id', 'l.name as lottery_name', 'd.draw_at'])
        .where('t.group_id', 'in', groupIds)
        .orderBy('d.draw_at')
        .orderBy('t.code')
        .execute()
    : [];
  const groups = new Map<string, { code: string; lotteryName: string; drawAt: Date }[]>();
  for (const g of groupRows) {
    const list = groups.get(g.group_id!) ?? [];
    list.push({ code: g.code, lotteryName: g.lottery_name, drawAt: g.draw_at });
    groups.set(g.group_id!, list);
  }
  const byId = new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        code: r.code,
        draw: { id: r.draw_id, lotteryName: r.lottery_name, status: r.draw_status, cutoffAt: r.cutoff_at, drawAt: r.draw_at, results: resultsFromDraw(r) },
        branch: { id: r.branch_id, code: r.branch_code, name: r.branch_name },
        seller: { id: r.seller_id, displayName: r.seller_name },
        soldAt: r.sold_at,
        totalStake: r.total_stake,
        prize: r.prize,
        payment: r.paid_at && r.paid_by ? { paidAt: r.paid_at, paidBy: { id: r.paid_by, displayName: r.paid_by_name ?? '' } } : null,
        lines: linesByTicket.get(r.id) ?? [],
        language: r.language,
        printed: r.printed === true, // pg returns a boolean for EXISTS
        commission: r.commission,
        cancellation: r.cancelled_at && r.cancelled_by ? { at: r.cancelled_at, by: { id: r.cancelled_by, displayName: r.cancelled_by_name ?? '' }, reason: r.cancel_reason } : null,
        group: r.group_id ? { id: r.group_id, tickets: groups.get(r.group_id) ?? [] } : null,
      } satisfies TicketView,
    ]),
  );
  return ids.flatMap((id) => {
    const view = byId.get(id);
    return view ? [view] : [];
  });
}

export async function ticketByCode(db: Kysely<Database>, rawCode: string, settings: RulesSettings): Promise<TicketView> {
  const code = normalizeTicketCode(rawCode);
  if (!isTicketCode(code)) throw apiError('TICKET_NOT_FOUND');
  const row = await db.selectFrom('ticket').select('id').where('code', '=', code).executeTakeFirst();
  if (!row) throw apiError('TICKET_NOT_FOUND');
  const [view] = await ticketViews(db, [row.id], settings);
  return view!;
}

/** A seller's own tickets for one draw, newest first, with totals. */
export async function sellerTickets(db: Kysely<Database>, sellerId: string, drawId: string, settings: RulesSettings) {
  const rows = await db.selectFrom('ticket').select('id').where('seller_id', '=', sellerId).where('draw_id', '=', drawId).orderBy('sold_at', 'desc').execute();
  const tickets = await ticketViews(db, rows.map((r) => r.id), settings);
  // Cancelled tickets stay listed (marked) but count for nothing.
  const live = tickets.filter((t) => !t.cancellation);
  const totalStake = live.reduce((sum, t) => sum + t.totalStake, 0n);
  const totalPrize = live.reduce((sum, t) => sum + (t.prize ?? 0n), 0n);
  const totalCommission = live.reduce((sum, t) => sum + t.commission, 0n);
  return { tickets, totals: { tickets: live.length, totalStake, totalPrize, totalCommission, cancelled: tickets.length - live.length } };
}

export function generateTicketCode(randomIndex: (max: number) => number): string {
  let code = '';
  for (let i = 0; i < 10; i++) code += CROCKFORD[randomIndex(CROCKFORD.length)];
  return code;
}
