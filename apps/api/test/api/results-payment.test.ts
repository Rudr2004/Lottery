import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { call, createHarness, dbNow, expectBetween, insertDraw, loginAll, resetWorld, saleOf, type Sessions, type World } from './harness';

const h = createHarness();
afterAll(() => h.close());
let world: World;
let s: Sessions;
beforeEach(async () => {
  world = await resetWorld(h.db);
  s = await loginAll(h.app);
});

type Line = { betType: string; numbers: number[]; stake: string };
const single = (n: number, stake: string): Line => ({ betType: 'SINGLE', numbers: [n], stake });

async function sell(cookie: string, lines: Line[], drawId = world.liveDrawId): Promise<string> {
  const response = await call(h.app, 'POST', '/api/tickets', cookie, saleOf(drawId, lines));
  expect(response.statusCode, response.body).toBe(201);
  return response.json().ticket.code as string;
}
const close = () => call(h.app, 'POST', `/api/draws/${world.liveDrawId}/close`, s.admin);
const enter = (results: number[], drawId = world.liveDrawId) => call(h.app, 'PUT', `/api/draws/${drawId}/results`, s.admin, { results });
const preview = (results: number[]) => call(h.app, 'POST', `/api/draws/${world.liveDrawId}/results/preview`, s.admin, { results });
const pay = (cookie: string, code: string) => call(h.app, 'POST', `/api/tickets/${code}/pay`, cookie);
const ticket = async (code: string) => (await call(h.app, 'GET', `/api/tickets/${code}`, s.admin)).json().ticket;

/**
 * Three tickets: A1 wins (single 1 at first position and pair 1-2), A2 loses, B1 wins (single 3 at third).
 * Results 1-2-3: A1 = 5×60 + 1×1000 = RD$1,300; B1 = 2×4 = RD$8.
 */
async function sellThree() {
  const a1 = await sell(s.sellerA, [single(1, '500'), { betType: 'PAIR', numbers: [2, 1], stake: '100' }]);
  const a2 = await sell(s.sellerA, [single(50, '300')]);
  const b1 = await sell(s.sellerB, [single(3, '200')]);
  return { a1, a2, b1 };
}

describe('results entry (A6, D-5, P-1..P-4)', () => {
  it('refuses results while the draw is open before its cut-off (RESULTS_NOT_ALLOWED_YET), and on a DRAFT draw', async () => {
    const response = await enter([1, 2, 3]);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: { code: 'RESULTS_NOT_ALLOWED_YET' } });
    expect((await preview([1, 2, 3])).json()).toEqual({ error: { code: 'RESULTS_NOT_ALLOWED_YET' } });
    expect((await enter([1, 2, 3], world.drawId)).json().error.code).toBe('RESULTS_NOT_ALLOWED_YET');
  });

  it('refuses results out of range or not exactly three whole numbers (INVALID_NUMBER, from rules-core validateResults)', async () => {
    await close();
    expect((await enter([0, 2, 3])).json()).toEqual({ error: { code: 'INVALID_NUMBER' } });
    expect((await enter([1, 2, 101])).json()).toEqual({ error: { code: 'INVALID_NUMBER' } });
    expect((await enter([1, 2])).json()).toEqual({ error: { code: 'INVALID_NUMBER' } });
    expect((await enter([1, 2, 3.5])).json().error.code).toMatch(/INVALID_(REQUEST|NUMBER)/);
  });

  it('preview shows winners count and total payout and changes nothing', async () => {
    const { a1 } = await sellThree();
    await close();
    const response = await preview([1, 2, 3]);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().preview).toMatchObject({ results: [1, 2, 3], tickets: 3, winningTickets: 2, totalPayout: '130800' });
    expect((await ticket(a1)).prize).toBeNull();
    expect((await call(h.app, 'GET', `/api/draws/${world.liveDrawId}`, s.admin)).json().draw.status).toBe('CLOSED');
  });

  it('preview and saved summary: total sales, profit or loss (sales − prizes) and the bets by type, winners first', async () => {
    await sellThree();
    await close();
    // Sales: 500 + 100 + 300 + 200 = RD$11; prizes RD$1,308 → a loss of RD$1,297.
    const expected = {
      totalSales: '1100',
      totalPayout: '130800',
      net: '-129700',
      byType: {
        SINGLE: {
          lines: 3,
          winningLines: 2,
          sales: '1000',
          prizes: '30800',
          bets: [
            { numbers: [1], lines: 1, stake: '500', prize: '30000' },
            { numbers: [3], lines: 1, stake: '200', prize: '800' },
            { numbers: [50], lines: 1, stake: '300', prize: '0' },
          ],
        },
        PAIR: { lines: 1, winningLines: 1, sales: '100', prizes: '100000', bets: [{ numbers: [1, 2], lines: 1, stake: '100', prize: '100000' }] },
        TRIPLE: { lines: 0, winningLines: 0, sales: '0', prizes: '0', bets: [] },
      },
    };
    expect((await preview([1, 2, 3])).json().preview).toMatchObject(expected);

    const none = await call(h.app, 'GET', `/api/draws/${world.liveDrawId}/results/summary`, s.admin);
    expect(none.json()).toEqual({ summary: null });
    await enter([1, 2, 3]);
    const saved = await call(h.app, 'GET', `/api/draws/${world.liveDrawId}/results/summary`, s.admin);
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().summary).toMatchObject({ results: [1, 2, 3], ...expected });
    expect((await call(h.app, 'GET', `/api/draws/${world.liveDrawId}/results/summary`, s.sellerA)).statusCode).toBe(403);
  });

  it('entering results stores every line and ticket prize in the same transaction (C-5); losers get 0', async () => {
    const { a1, a2, b1 } = await sellThree();
    await close();
    const response = await enter([1, 2, 3]);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().summary).toMatchObject({ results: [1, 2, 3], tickets: 3, winningTickets: 2, totalPayout: '130800' });
    expect(response.json().draw).toMatchObject({ status: 'RESULTS_ENTERED', results: [1, 2, 3] });
    expect(response.json().draw.resultsEnteredAt).not.toBeNull();

    const winner = await ticket(a1);
    expect(winner.prize).toBe('130000');
    expect(winner.lines.map((l: { prize: string }) => l.prize)).toEqual(['30000', '100000']);
    expect((await ticket(a2)).prize).toBe('0');
    expect((await ticket(b1)).prize).toBe('800');
  });

  it('a draw still OPEN after its cut-off goes through CLOSED, recording closed_at', async () => {
    const drawId = await insertDraw(h.db, world.lotteryId, { status: 'OPEN', openOffset: '-2 hours', cutoffOffset: '-1 second' });
    const response = await enter([7, 7, 7], drawId);
    expect(response.statusCode, response.body).toBe(200);
    const draw = response.json().draw;
    expect(draw.status).toBe('RESULTS_ENTERED');
    expect(draw.closedAt).not.toBeNull();
    expect(draw.closedAt).toBe(draw.resultsEnteredAt);
  });

  it('a correction recalculates every prize while nothing is paid', async () => {
    const { a1, a2, b1 } = await sellThree();
    await close();
    await enter([1, 2, 3]);
    const corrected = await enter([50, 9, 8]);
    expect(corrected.statusCode, corrected.body).toBe(200);
    expect(corrected.json().summary).toMatchObject({ results: [50, 9, 8], tickets: 3, winningTickets: 1, totalPayout: '18000' });
    expect((await ticket(a1)).prize).toBe('0');
    expect((await ticket(a2)).prize).toBe('18000');
    expect((await ticket(b1)).prize).toBe('0');
  });

  it('once any ticket is paid, a correction is RESULTS_LOCKED_PAID (preview says so too) and nothing changes', async () => {
    const { a1 } = await sellThree();
    await close();
    await enter([1, 2, 3]);
    expect((await pay(s.sellerB, a1)).statusCode).toBe(200);
    const response = await enter([50, 9, 8]);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: { code: 'RESULTS_LOCKED_PAID' } });
    expect((await preview([50, 9, 8])).json()).toEqual({ error: { code: 'RESULTS_LOCKED_PAID' } });
    expect((await ticket(a1)).prize).toBe('130000');
    expect((await call(h.app, 'GET', `/api/draws/${world.liveDrawId}`, s.admin)).json().draw.results).toEqual([1, 2, 3]);
  });

  it('unknown draw is NOT_FOUND', async () => {
    expect((await enter([1, 2, 3], crypto.randomUUID())).json()).toEqual({ error: { code: 'NOT_FOUND' } });
  });
});

describe('payment (S4, Y-1..Y-3, invariant 5)', () => {
  it('a seller of another branch can pay a winner; the ticket records who and when', async () => {
    const { a1 } = await sellThree();
    await close();
    await enter([1, 2, 3]);
    const before = await dbNow(h.db);
    const response = await pay(s.sellerB, a1);
    expect(response.statusCode, response.body).toBe(200);
    const paid = response.json().ticket;
    expect(paid.payment.paidBy).toEqual({ id: world.sellerIds[1], displayName: 'Vendedor B' });
    expectBetween(paid.payment.paidAt, before, await dbNow(h.db));
  });

  it('an admin can pay; the code may be typed in lower case with dashes', async () => {
    const { b1 } = await sellThree();
    await close();
    await enter([1, 2, 3]);
    const typed = `${b1.slice(0, 5)}-${b1.slice(5)}`.toLowerCase();
    expect((await pay(s.admin, typed)).json().ticket.payment.paidBy.displayName).toBe('Administrador');
  });

  it('paying twice is ALREADY_PAID with who paid and when', async () => {
    const { a1 } = await sellThree();
    await close();
    await enter([1, 2, 3]);
    const first = (await pay(s.sellerA, a1)).json().ticket;
    const second = await pay(s.admin, a1);
    expect(second.statusCode).toBe(409);
    expect(second.json()).toEqual({ error: { code: 'ALREADY_PAID', paidBy: { id: world.sellerIds[0], displayName: 'Vendedor A' }, paidAt: first.payment.paidAt } });
  });

  it('parallel payments of one ticket: exactly one succeeds, every other one is ALREADY_PAID with the winner named', async () => {
    const { a1 } = await sellThree();
    await close();
    await enter([1, 2, 3]);
    const responses = await Promise.all([s.admin, s.sellerA, s.sellerB, s.admin, s.sellerA, s.sellerB].map((cookie) => pay(cookie, a1)));
    const ok = responses.filter((r) => r.statusCode === 200);
    expect(ok).toHaveLength(1);
    const payer = ok[0]!.json().ticket.payment;
    for (const r of responses.filter((x) => x.statusCode !== 200)) {
      expect(r.json()).toEqual({ error: { code: 'ALREADY_PAID', paidBy: payer.paidBy, paidAt: payer.paidAt } });
    }
  });

  it('a losing ticket is NOT_A_WINNER; before results it is RESULTS_NOT_ENTERED; an unknown code is TICKET_NOT_FOUND', async () => {
    const { a1, a2 } = await sellThree();
    expect((await pay(s.sellerA, a1)).json()).toEqual({ error: { code: 'RESULTS_NOT_ENTERED' } });
    await close();
    expect((await pay(s.sellerA, a1)).json()).toEqual({ error: { code: 'RESULTS_NOT_ENTERED' } });
    await enter([1, 2, 3]);
    expect((await pay(s.sellerA, a2)).json()).toEqual({ error: { code: 'NOT_A_WINNER' } });
    expect((await ticket(a2)).payment).toBeNull();
    expect((await pay(s.sellerA, 'ZZZZZZZZZZ')).json()).toEqual({ error: { code: 'TICKET_NOT_FOUND' } });
    expect((await pay(s.sellerA, 'bad')).json()).toEqual({ error: { code: 'TICKET_NOT_FOUND' } });
  });
});

describe('numbers bet most (A6, D86)', () => {
  const numbers = (drawId = world.liveDrawId) => call(h.app, 'GET', `/api/draws/${drawId}/numbers`, s.admin);

  it('each number with its stake by bet type, the total and what quiniela pays if it comes 1st; highest total first', async () => {
    await sellThree(); // single 1 RD$5 + pair 1-2 RD$1; single 50 RD$3; single 3 RD$2
    const response = await numbers();
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().numbers).toEqual([
      { number: 1, lines: 2, single: '500', pair: '100', triple: '0', total: '600', singleIfFirst: '30000' },
      { number: 50, lines: 1, single: '300', pair: '0', triple: '0', total: '300', singleIfFirst: '18000' },
      { number: 3, lines: 1, single: '200', pair: '0', triple: '0', total: '200', singleIfFirst: '12000' },
      { number: 2, lines: 1, single: '0', pair: '100', triple: '0', total: '100', singleIfFirst: '0' },
    ]);
    // Read only: the same after results are entered, and nothing about the draw changed.
    await close();
    await enter([1, 2, 3]);
    expect((await numbers()).json().numbers[0]).toMatchObject({ number: 1, total: '600' });
  });

  it('a draw without sales has no rows; an unknown draw is NOT_FOUND', async () => {
    expect((await numbers()).json()).toEqual({ numbers: [] });
    const unknown = await numbers('00000000-0000-4000-8000-000000000000');
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: { code: 'NOT_FOUND' } });
  });
});

describe('watch screen (D88)', () => {
  it('every number with its quiniela stake across shops (0 when none), palés and tripletas most bet first, sales and tickets', async () => {
    await sellThree();
    await sell(s.sellerB, [{ betType: 'PAIR', numbers: [1, 2], stake: '300' }, { betType: 'TRIPLE', numbers: [9, 8, 7], stake: '100' }]);
    const response = await call(h.app, 'GET', `/api/draws/${world.liveDrawId}/watch`, s.admin);
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json();
    expect(body.draw).toMatchObject({ id: world.liveDrawId, status: 'OPEN' });
    expect(body.numbers).toHaveLength(99);
    expect(body.numbers[0]).toEqual({ number: 1, lines: 1, stake: '500', ifFirst: '30000' });
    expect(body.numbers.find((n: { number: number }) => n.number === 2)).toEqual({ number: 2, lines: 0, stake: '0', ifFirst: '0' });
    expect(body.pairs).toEqual([{ numbers: [1, 2], lines: 2, stake: '400', ifHit: '400000' }]);
    expect(body.triples).toEqual([{ numbers: [7, 8, 9], lines: 1, stake: '100', ifHit: '2000000' }]);
    expect(body).toMatchObject({ tickets: 4, lines: 6, sales: '1500' });
    expect(typeof body.serverNow).toBe('string');
    expect((await call(h.app, 'GET', '/api/draws/00000000-0000-0000-0000-000000000000/watch', s.admin)).statusCode).toBe(404);
  });
});

describe('winners and report (A7, A8, invariant 7)', () => {
  it('winners list with totals: total, paid, unpaid', async () => {
    const { a1, b1 } = await sellThree();
    await close();
    await enter([1, 2, 3]);
    await pay(s.sellerA, b1);
    const body = (await call(h.app, 'GET', `/api/draws/${world.liveDrawId}/winners`, s.admin)).json();
    expect(body.tickets.map((t: { code: string }) => t.code).sort()).toEqual([a1, b1].sort());
    expect(body.totals).toEqual({ winningTickets: 2, totalPayout: '130800', paid: '800', unpaid: '130000' });
  });

  it('report by seller and by branch; seller, branch and draw totals agree', async () => {
    const branch = (await call(h.app, 'POST', '/api/branches', s.admin, { code: 'SUC-02', name: 'Sucursal Norte' })).json().branch;
    await call(h.app, 'POST', '/api/sellers', s.admin, { username: 'vendedor.c', displayName: 'Vendedor C', password: 'clave-c-123', branchId: branch.id });
    const login = await h.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'vendedor.c', password: 'clave-c-123' } });
    const sellerC = `lottery_session=${login.cookies.find((c) => c.name === 'lottery_session')!.value}`;

    const { a1 } = await sellThree();
    await sell(sellerC, [single(1, '100'), single(60, '1000')]);
    await close();
    await enter([1, 2, 3]);
    await pay(s.sellerB, a1);

    const report = (await call(h.app, 'GET', `/api/draws/${world.liveDrawId}/report`, s.admin)).json();
    expect(report.totalsAgree).toBe(true);
    expect(report.total).toEqual({ tickets: 4, sales: '2200', prizes: '136800', prizesPaid: '130000', net: '-134600', commission: '0' });
    const bySeller = Object.fromEntries(report.bySeller.map((r: { sellerName: string }) => [r.sellerName, r]));
    expect(bySeller['Vendedor A']).toMatchObject({ tickets: 2, sales: '900', prizes: '130000', prizesPaid: '130000', branchName: 'Sucursal Principal' });
    expect(bySeller['Vendedor B']).toMatchObject({ tickets: 1, sales: '200', prizes: '800', prizesPaid: '0' });
    expect(bySeller['Vendedor C']).toMatchObject({ tickets: 1, sales: '1100', prizes: '6000', branchName: 'Sucursal Norte' });
    const byBranch = Object.fromEntries(report.byBranch.map((r: { branchCode: string }) => [r.branchCode, r]));
    expect(byBranch['SUC-01']).toMatchObject({ tickets: 3, sales: '1100', prizes: '130800' });
    expect(byBranch['SUC-02']).toMatchObject({ tickets: 1, sales: '1100', prizes: '6000' });
  });

  it('the report works before results (prizes 0) and for an unknown draw is NOT_FOUND', async () => {
    await sellThree();
    const report = (await call(h.app, 'GET', `/api/draws/${world.liveDrawId}/report`, s.admin)).json();
    expect(report.total).toEqual({ tickets: 3, sales: '1100', prizes: '0', prizesPaid: '0', net: '1100', commission: '0' });
    expect(report.totalsAgree).toBe(true);
    expect((await call(h.app, 'GET', `/api/draws/${crypto.randomUUID()}/report`, s.admin)).json()).toEqual({ error: { code: 'NOT_FOUND' } });
  });

  it("my sales shows the seller's prizes after results", async () => {
    await sellThree();
    await close();
    await enter([1, 2, 3]);
    const mine = (await call(h.app, 'GET', `/api/my/tickets?drawId=${world.liveDrawId}`, s.sellerA)).json();
    expect(mine.totals).toEqual({ tickets: 2, totalStake: '900', totalPrize: '130000', totalCommission: '0', cancelled: 0 });
  });
});
