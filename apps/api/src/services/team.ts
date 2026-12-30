import type { RulesSettings } from '@lottery/rules-core';
import type { Kysely } from 'kysely';
import type { Database } from '../db/schema';
import { apiError } from '../http/errors';
import type { SessionUser } from './auth';
import { ticketViews } from './tickets';

/**
 * C-12, a manager's view of their group of sellers: the sellers, the draws to look at, and for the
 * chosen draw (the given one, else the latest) each seller's sales, commission and prizes plus every
 * ticket the group sold on it. Cancelled tickets are listed (the manager may have cancelled them)
 * but count for nothing. Read only.
 */
export async function teamOverview(db: Kysely<Database>, manager: SessionUser, drawId: string | undefined, settings: RulesSettings) {
  if (manager.role !== 'MANAGER') throw apiError('FORBIDDEN');
  const sellers = await db
    .selectFrom('app_user as u')
    .innerJoin('branch as b', 'b.id', 'u.branch_id')
    .select(['u.id', 'u.display_name as displayName', 'u.username', 'u.active', 'u.commission_bp as commissionBp', 'b.name as branchName'])
    .where('u.manager_id', '=', manager.id)
    .orderBy('u.display_name')
    .execute();

  const draws = await db
    .selectFrom('draw as d')
    .innerJoin('lottery as l', 'l.id', 'd.lottery_id')
    .select(['d.id', 'l.name as lotteryName', 'd.status', 'd.draw_at as drawAt', 'd.cutoff_at as cutoffAt'])
    .where('d.status', '<>', 'DRAFT')
    .orderBy('d.draw_at', 'desc')
    .limit(30)
    .execute();

  const draw = drawId ? draws.find((d) => d.id === drawId) : draws[0];
  if (drawId && !draw) throw apiError('NOT_FOUND');
  const sellerIds = sellers.map((s) => s.id);
  if (!draw || sellerIds.length === 0) {
    return { sellers, draws, draw: draw ?? null, bySeller: [], totals: emptyTotals(), tickets: [] };
  }

  const rows = await db
    .selectFrom('ticket')
    .select('id')
    .where('draw_id', '=', draw.id)
    .where('seller_id', 'in', sellerIds)
    .orderBy('sold_at', 'desc')
    .execute();
  const tickets = await ticketViews(db, rows.map((r) => r.id), settings);

  const bySeller = sellers.map((s) => {
    const own = tickets.filter((t) => t.seller.id === s.id);
    const live = own.filter((t) => !t.cancellation);
    return {
      sellerId: s.id,
      sellerName: s.displayName,
      tickets: live.length,
      cancelled: own.length - live.length,
      sales: live.reduce((sum, t) => sum + t.totalStake, 0n),
      commission: live.reduce((sum, t) => sum + t.commission, 0n),
      prizes: live.reduce((sum, t) => sum + (t.prize ?? 0n), 0n),
    };
  });
  const totals = bySeller.reduce(
    (acc, r) => ({
      tickets: acc.tickets + r.tickets,
      cancelled: acc.cancelled + r.cancelled,
      sales: acc.sales + r.sales,
      commission: acc.commission + r.commission,
      prizes: acc.prizes + r.prizes,
    }),
    emptyTotals(),
  );
  return { sellers, draws, draw, bySeller, totals, tickets };
}

const emptyTotals = () => ({ tickets: 0, cancelled: 0, sales: 0n, commission: 0n, prizes: 0n });
