import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildDrawReport, sumRows, type ReportTicket } from '../src/report';
import { pesos } from './support/fixtures';

describe('buildDrawReport (R-1, I-7)', () => {
  it('breaks a draw down by seller and by branch', () => {
    const tickets: ReportTicket[] = [
      { sellerId: 'A', branchId: 'B1', sales: pesos(18), prize: pesos(1080), paid: true },
      { sellerId: 'B', branchId: 'B1', sales: pesos(2), prize: 0n, paid: false },
      { sellerId: 'A', branchId: 'B1', sales: pesos(5), prize: pesos(40), paid: false },
      { sellerId: 'C', branchId: 'B2', sales: pesos(10), prize: 0n, paid: false },
    ];
    const report = buildDrawReport(tickets);
    expect(report.total).toEqual({ sales: pesos(35), prizes: pesos(1120), prizesPaid: pesos(1080), net: pesos(35 - 1120), tickets: 4 });
    expect(report.bySeller).toEqual([
      { sellerId: 'A', branchId: 'B1', sales: pesos(23), prizes: pesos(1120), prizesPaid: pesos(1080), net: pesos(23 - 1120), tickets: 2 },
      { sellerId: 'B', branchId: 'B1', sales: pesos(2), prizes: 0n, prizesPaid: 0n, net: pesos(2), tickets: 1 },
      { sellerId: 'C', branchId: 'B2', sales: pesos(10), prizes: 0n, prizesPaid: 0n, net: pesos(10), tickets: 1 },
    ]);
    expect(report.byBranch).toEqual([
      { branchId: 'B1', sales: pesos(25), prizes: pesos(1120), prizesPaid: pesos(1080), net: pesos(25 - 1120), tickets: 3 },
      { branchId: 'B2', sales: pesos(10), prizes: 0n, prizesPaid: 0n, net: pesos(10), tickets: 1 },
    ]);
  });

  it('an empty draw reports zeros', () => {
    expect(buildDrawReport([])).toEqual({ bySeller: [], byBranch: [], total: { sales: 0n, prizes: 0n, prizesPaid: 0n, net: 0n, tickets: 0 } });
  });

  it('property: seller totals = branch totals = draw total (I-7)', async () => {
    const ticketArb: fc.Arbitrary<ReportTicket> = fc.record({
      sellerId: fc.constantFrom('s1', 's2', 's3', 's4'),
      branchId: fc.constantFrom('b1', 'b2'),
      sales: fc.bigInt({ min: 1n, max: 100_000n }).map((p) => p * 100n),
      prize: fc.oneof(fc.constant(0n), fc.bigInt({ min: 1n, max: 10_000_000n }).map((p) => p * 100n)),
      paid: fc.boolean(),
    }).map((t) => ({ ...t, paid: t.paid && t.prize > 0n }));

    await fc.assert(
      fc.property(fc.array(ticketArb, { maxLength: 60 }), (tickets) => {
        const report = buildDrawReport(tickets);
        expect(sumRows(report.bySeller)).toEqual(report.total);
        expect(sumRows(report.byBranch)).toEqual(report.total);
        expect(report.total.sales).toBe(tickets.reduce((s, t) => s + t.sales, 0n));
        expect(report.total.prizes).toBe(tickets.reduce((s, t) => s + t.prize, 0n));
        expect(report.total.tickets).toBe(tickets.length);
        expect(report.total.prizesPaid).toBe(tickets.filter((t) => t.paid).reduce((s, t) => s + t.prize, 0n));
        expect(report.total.net).toBe(report.total.sales - report.total.prizes);
      }),
      { numRuns: 2000 },
    );
  });
});
