import { buildDrawReport, numberExposure, sumRows, watchBoard, type RulesSettings } from '@lottery/rules-core';
import type { Kysely } from 'kysely';
import { readClock } from '../db/clock';
import type { Database } from '../db/schema';
import { getDraw } from './draws';
import { ticketViews } from './tickets';

/**
 * The numbers bet most in a draw (A6 results, D86): rules-core numberExposure over every sold line.
 * Read only; any status (a draft simply has none).
 */
export async function drawNumberExposure(db: Kysely<Database>, drawId: string) {
  const draw = await getDraw(db, drawId);
  const lines = await db
    .selectFrom('ticket_line as l')
    .innerJoin('ticket as t', 't.id', 'l.ticket_id')
    .select(['l.bet_type', 'l.numbers', 'l.stake'])
    .where('t.draw_id', '=', drawId)
    .where('t.cancelled_at', 'is', null)
    .execute();
  return { numbers: numberExposure(lines.map((l) => ({ betType: l.bet_type, numbers: l.numbers, stake: l.stake })), draw.payouts.single.first) };
}

/**
 * D88, the owner's watch screen: rules-core watchBoard over every sold line of the draw, from every
 * shop, with the draw and the database clock so the screen can say how fresh it is. Read only.
 */
export async function drawWatch(db: Kysely<Database>, drawId: string, settings: RulesSettings) {
  const draw = await getDraw(db, drawId);
  const lines = await db
    .selectFrom('ticket_line as l')
    .innerJoin('ticket as t', 't.id', 'l.ticket_id')
    .select(['l.bet_type', 'l.numbers', 'l.stake'])
    .where('t.draw_id', '=', drawId)
    .where('t.cancelled_at', 'is', null)
    .execute();
  const tickets = await db.selectFrom('ticket').select((eb) => eb.fn.countAll<string>().as('count')).where('draw_id', '=', drawId).where('cancelled_at', 'is', null).executeTakeFirstOrThrow();
  const { pair, single, triple } = draw.payouts;
  const pairTop = [pair.firstSecond, pair.firstThird, pair.secondThird].reduce((a, b) => (b > a ? b : a));
  const board = watchBoard(
    lines.map((l) => ({ betType: l.bet_type, numbers: l.numbers, stake: l.stake })),
    settings,
    { singleFirst: single.first, pairTop, tripleAll: triple.all },
  );
  return {
    draw: { id: draw.id, lotteryName: draw.lottery.name, status: draw.status, cutoffAt: draw.cutoffAt, drawAt: draw.drawAt, results: draw.results },
    tickets: Number(tickets.count),
    ...board,
    serverNow: new Date((await readClock(db)).ms),
  };
}

/** The draw report (A8): rules-core buildDrawReport over every ticket, with names attached. */
export async function drawReport(db: Kysely<Database>, drawId: string) {
  const draw = await getDraw(db, drawId);
  const rows = await db
    .selectFrom('ticket')
    .select(['seller_id', 'branch_id', 'total_stake', 'prize', 'paid_at', 'commission'])
    .where('draw_id', '=', drawId)
    .where('cancelled_at', 'is', null)
    .execute();
  const report = buildDrawReport(rows.map((r) => ({ sellerId: r.seller_id, branchId: r.branch_id, sales: r.total_stake, prize: r.prize ?? 0n, paid: r.paid_at !== null })));

  const sellers = new Map((await db.selectFrom('app_user').select(['id', 'display_name']).execute()).map((u) => [u.id, u.display_name]));
  const branches = new Map((await db.selectFrom('branch').select(['id', 'code', 'name']).execute()).map((b) => [b.id, b]));
  const sellerTotals = sumRows(report.bySeller);
  const branchTotals = sumRows(report.byBranch);
  // Seller commission (fixed per ticket at the sale), per seller and in total.
  const commissionBySeller = new Map<string, bigint>();
  for (const r of rows) commissionBySeller.set(r.seller_id, (commissionBySeller.get(r.seller_id) ?? 0n) + r.commission);
  const totalCommission = rows.reduce((sum, r) => sum + r.commission, 0n);
  const same = (a: typeof sellerTotals, b: typeof sellerTotals) => a.sales === b.sales && a.prizes === b.prizes && a.prizesPaid === b.prizesPaid && a.net === b.net && a.tickets === b.tickets;

  return {
    draw: { id: draw.id, lotteryName: draw.lottery.name, status: draw.status, drawAt: draw.drawAt, results: draw.results },
    bySeller: report.bySeller.map((r) => ({ ...r, commission: commissionBySeller.get(r.sellerId) ?? 0n, sellerName: sellers.get(r.sellerId) ?? '', branchName: branches.get(r.branchId)?.name ?? '' })),
    byBranch: report.byBranch.map((r) => ({ ...r, branchCode: branches.get(r.branchId)?.code ?? '', branchName: branches.get(r.branchId)?.name ?? '' })),
    total: { ...report.total, commission: totalCommission },
    /** Invariant 7, checked on every report. */
    totalsAgree: same(sellerTotals, report.total) && same(branchTotals, report.total),
  };
}

/** Winning tickets of a draw (A7), with totals: total payout, paid, unpaid. */
export async function drawWinners(db: Kysely<Database>, drawId: string, settings: RulesSettings) {
  await getDraw(db, drawId);
  const rows = await db.selectFrom('ticket').select('id').where('draw_id', '=', drawId).where('prize', '>', 0n).orderBy('sold_at').execute();
  const tickets = await ticketViews(db, rows.map((r) => r.id), settings);
  let totalPayout = 0n;
  let paid = 0n;
  for (const t of tickets) {
    totalPayout += t.prize ?? 0n;
    if (t.payment) paid += t.prize ?? 0n;
  }
  return { tickets, totals: { winningTickets: tickets.length, totalPayout, paid, unpaid: totalPayout - paid } };
}
