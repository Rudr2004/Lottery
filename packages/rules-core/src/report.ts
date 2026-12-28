import type { Centavos } from './money';

/** One ticket as the report sees it. */
export interface ReportTicket {
  readonly sellerId: string;
  /** The branch the ticket was sold at (stored on the ticket at sale time). */
  readonly branchId: string;
  /** Total stake of the ticket. */
  readonly sales: Centavos;
  /** Total prize (0 until results are entered). */
  readonly prize: Centavos;
  readonly paid: boolean;
}

export interface ReportTotals {
  readonly sales: Centavos;
  readonly prizes: Centavos;
  readonly prizesPaid: Centavos;
  /** sales − prizes. May be negative: it is a computed figure, not a stored amount. */
  readonly net: Centavos;
  readonly tickets: number;
}

export interface SellerRow extends ReportTotals {
  readonly sellerId: string;
  readonly branchId: string;
}

export interface BranchRow extends ReportTotals {
  readonly branchId: string;
}

export interface DrawReport {
  /** One row per (seller, branch), sorted by branch then seller. */
  readonly bySeller: readonly SellerRow[];
  /** One row per branch, sorted by branch. */
  readonly byBranch: readonly BranchRow[];
  readonly total: ReportTotals;
}

interface Accumulator {
  sales: Centavos;
  prizes: Centavos;
  prizesPaid: Centavos;
  tickets: number;
}

const emptyAccumulator = (): Accumulator => ({ sales: 0n, prizes: 0n, prizesPaid: 0n, tickets: 0 });

function add(acc: Accumulator, ticket: ReportTicket): void {
  acc.sales += ticket.sales;
  acc.prizes += ticket.prize;
  if (ticket.paid) acc.prizesPaid += ticket.prize;
  acc.tickets += 1;
}

function totals(acc: Accumulator): ReportTotals {
  return { sales: acc.sales, prizes: acc.prizes, prizesPaid: acc.prizesPaid, net: acc.sales - acc.prizes, tickets: acc.tickets };
}

const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Draw report: sales, prizes, prizes paid and net, by seller and by branch. Every ticket is
 * counted exactly once in each breakdown, so seller totals = branch totals = draw total
 * (invariant 7).
 */
export function buildDrawReport(tickets: readonly ReportTicket[]): DrawReport {
  const sellers = new Map<string, { sellerId: string; branchId: string; acc: Accumulator }>();
  const branches = new Map<string, Accumulator>();
  const all = emptyAccumulator();

  for (const ticket of tickets) {
    const sellerKey = JSON.stringify([ticket.branchId, ticket.sellerId]);
    let seller = sellers.get(sellerKey);
    if (!seller) {
      seller = { sellerId: ticket.sellerId, branchId: ticket.branchId, acc: emptyAccumulator() };
      sellers.set(sellerKey, seller);
    }
    add(seller.acc, ticket);

    let branch = branches.get(ticket.branchId);
    if (!branch) {
      branch = emptyAccumulator();
      branches.set(ticket.branchId, branch);
    }
    add(branch, ticket);
    add(all, ticket);
  }

  const bySeller = [...sellers.values()]
    .map(({ sellerId, branchId, acc }) => ({ sellerId, branchId, ...totals(acc) }))
    .sort((a, b) => byString(a.branchId, b.branchId) || byString(a.sellerId, b.sellerId));
  const byBranch = [...branches.entries()]
    .map(([branchId, acc]) => ({ branchId, ...totals(acc) }))
    .sort((a, b) => byString(a.branchId, b.branchId));

  return { bySeller, byBranch, total: totals(all) };
}

/** Sums a list of rows. Used to check that each breakdown adds up to the draw total. */
export function sumRows(rows: readonly ReportTotals[]): ReportTotals {
  const acc = emptyAccumulator();
  for (const row of rows) {
    acc.sales += row.sales;
    acc.prizes += row.prizes;
    acc.prizesPaid += row.prizesPaid;
    acc.tickets += row.tickets;
  }
  return totals(acc);
}
