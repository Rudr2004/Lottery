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

const sell = (cookie: string, body: unknown) => call(h.app, 'POST', '/api/tickets', cookie, body);
const single = (n: number, stake: string) => ({ betType: 'SINGLE', numbers: [n], stake });

describe('POST /api/tickets: a successful sale (S1, S2)', () => {
  it('returns the ticket with code, seller, branch, lines, total and potential winnings, money as strings', async () => {
    const response = await sell(
      s.sellerA,
      saleOf(world.liveDrawId, [single(7, '500'), { betType: 'PAIR', numbers: [20, 3], stake: '100' }, { betType: 'TRIPLE', numbers: [9, 1, 5], stake: '100' }]),
    );
    expect(response.statusCode, response.body).toBe(201);
    const { ticket, replayed } = response.json();
    expect(replayed).toBe(false);
    expect(ticket.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{10}$/);
    expect(ticket).toMatchObject({
      draw: { id: world.liveDrawId, status: 'OPEN', results: null },
      branch: { id: world.branchId, code: 'SUC-01' },
      seller: { id: world.sellerIds[0], displayName: 'Vendedor A' },
      totalStake: '700',
      prize: null,
      payment: null,
    });
    // Pair and triple numbers are stored sorted (B-2, B-3).
    expect(ticket.lines).toEqual([
      { lineIndex: 0, betType: 'SINGLE', numbers: [7], stake: '500', prize: null, potential: { betType: 'SINGLE', first: '30000', second: '4000', third: '2000', max: '36000' } },
      { lineIndex: 1, betType: 'PAIR', numbers: [3, 20], stake: '100', prize: null, potential: { betType: 'PAIR', firstSecond: '100000', firstThird: '100000', secondThird: '10000', max: '100000' } },
      { lineIndex: 2, betType: 'TRIPLE', numbers: [1, 5, 9], stake: '100', prize: null, potential: { betType: 'TRIPLE', all: '2000000', twoOfThree: '10000', max: '2000000' } },
    ]);
  });

  it('sold_at comes from the database clock and the counters move by the stakes', async () => {
    const before = await dbNow(h.db);
    const { ticket } = (await sell(s.sellerA, saleOf(world.liveDrawId, [single(7, '500'), single(7, '300')]))).json();
    expectBetween(ticket.soldAt, before, await dbNow(h.db));
    const usage = (await call(h.app, 'GET', `/api/draws/${world.liveDrawId}/limits`, s.admin)).json();
    expect(usage.total).toMatchObject({ consumed: '800' });
    expect(usage.keys).toEqual([expect.objectContaining({ keyId: 'SINGLE:007', consumed: '800', limit: '2000', available: '1200', percentUsed: 40 })]);
  });

  it('the ticket can be read back by code by any user (A9, S2), case-insensitively', async () => {
    const { ticket } = (await sell(s.sellerA, saleOf(world.liveDrawId, [single(7, '500')]))).json();
    const viaAdmin = await call(h.app, 'GET', `/api/tickets/${ticket.code}`, s.admin);
    const viaOtherSeller = await call(h.app, 'GET', `/api/tickets/${String(ticket.code).toLowerCase()}`, s.sellerB);
    expect(viaAdmin.json().ticket).toEqual(ticket);
    expect(viaOtherSeller.json().ticket).toEqual(ticket);
    expect((await call(h.app, 'GET', '/api/tickets/ZZZZZZZZZZ', s.admin)).json()).toEqual({ error: { code: 'TICKET_NOT_FOUND' } });
    expect((await call(h.app, 'GET', '/api/tickets/not-a-code', s.admin)).json()).toEqual({ error: { code: 'TICKET_NOT_FOUND' } });
  });

  it('the seller and branch are the logged-in seller, whatever the body says', async () => {
    const response = await sell(s.sellerB, { ...saleOf(world.liveDrawId, [single(7, '500')]), sellerId: world.sellerIds[0], branchId: world.branchId });
    // Unknown fields are refused outright, so a client cannot even try to choose them.
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('INVALID_REQUEST');
    const ok = (await sell(s.sellerB, saleOf(world.liveDrawId, [single(7, '500')]))).json();
    expect(ok.ticket.seller.id).toBe(world.sellerIds[1]);
  });
});

describe('validation: the whole ticket is refused with a code per failing line (B-1..B-5)', () => {
  it('reports each bad line with its index; nothing is sold or counted', async () => {
    const response = await sell(
      s.sellerA,
      saleOf(world.liveDrawId, [single(7, '500'), single(101, '500'), { betType: 'PAIR', numbers: [4, 4], stake: '100' }, single(8, '150'), single(9, '0')]),
    );
    // The error code is the first failing line's code (a code from the brief's list); every failing line is listed.
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: {
        code: 'INVALID_NUMBER',
        lines: [
          { lineIndex: 1, code: 'INVALID_NUMBER' },
          { lineIndex: 2, code: 'DUPLICATE_NUMBERS' },
          { lineIndex: 3, code: 'INVALID_STAKE' },
          { lineIndex: 4, code: 'INVALID_STAKE' },
        ],
      },
    });
    const usage = (await call(h.app, 'GET', `/api/draws/${world.liveDrawId}/limits`, s.admin)).json();
    expect(usage.keys).toEqual([]);
    expect(usage.total.consumed).toBe('0');
  });

  it('an empty ticket is EMPTY_TICKET; a wrong count of numbers for the bet type is INVALID_NUMBER', async () => {
    expect((await sell(s.sellerA, saleOf(world.liveDrawId, []))).json().error.code).toBe('EMPTY_TICKET');
    const wrongCount = await sell(s.sellerA, saleOf(world.liveDrawId, [{ betType: 'PAIR', numbers: [4], stake: '100' }]));
    expect(wrongCount.json()).toEqual({ error: { code: 'INVALID_NUMBER', lines: [{ lineIndex: 0, code: 'INVALID_NUMBER' }] } });
  });

  it('a stake that is not a string of digits is INVALID_REQUEST (money never arrives as a JSON number)', async () => {
    const response = await sell(s.sellerA, saleOf(world.liveDrawId, [{ betType: 'SINGLE', numbers: [7], stake: 500 as unknown as string }]));
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('INVALID_REQUEST');
  });

  it('an unknown draw is NOT_FOUND', async () => {
    expect((await sell(s.sellerA, saleOf(crypto.randomUUID(), [single(7, '500')]))).json()).toEqual({ error: { code: 'NOT_FOUND' } });
  });
});

describe('limits (L-1..L-4, J2)', () => {
  it('RD$18 then RD$5 on the same key from another seller → LIMIT_EXCEEDED with Available RD$2; RD$2 then succeeds; usage 20/20', async () => {
    expect((await sell(s.sellerA, saleOf(world.liveDrawId, [single(1, '1800')]))).statusCode).toBe(201);

    const rejected = await sell(s.sellerB, saleOf(world.liveDrawId, [single(30, '100'), single(1, '500')]));
    expect(rejected.statusCode).toBe(409);
    expect(rejected.json()).toEqual({ error: { code: 'LIMIT_EXCEEDED', lines: [{ lineIndex: 1, keyId: 'SINGLE:001', available: '200' }] } });

    expect((await sell(s.sellerB, saleOf(world.liveDrawId, [single(1, '200')]))).statusCode).toBe(201);
    const usage = (await call(h.app, 'GET', `/api/draws/${world.liveDrawId}/limits`, s.admin)).json();
    expect(usage.keys).toEqual([expect.objectContaining({ keyId: 'SINGLE:001', consumed: '2000', limit: '2000', available: '0', percentUsed: 100 })]);
    // The rejected ticket left nothing behind: single 30 was never counted.
    expect(usage.total.consumed).toBe('2000');
  });

  it('two lines on the same key in one ticket count together', async () => {
    const response = await sell(s.sellerA, saleOf(world.liveDrawId, [single(1, '1500'), single(1, '600')]));
    expect(response.json()).toEqual({
      error: {
        code: 'LIMIT_EXCEEDED',
        lines: [
          { lineIndex: 0, keyId: 'SINGLE:001', available: '2000' },
          { lineIndex: 1, keyId: 'SINGLE:001', available: '2000' },
        ],
      },
    });
  });

  it('pair keys ignore the order the numbers were typed in', async () => {
    await sell(s.sellerA, saleOf(world.liveDrawId, [{ betType: 'PAIR', numbers: [5, 9], stake: '1500' }]));
    const response = await sell(s.sellerB, saleOf(world.liveDrawId, [{ betType: 'PAIR', numbers: [9, 5], stake: '600' }]));
    expect(response.json()).toEqual({ error: { code: 'LIMIT_EXCEEDED', lines: [{ lineIndex: 0, keyId: 'PAIR:005-009', available: '500' }] } });
  });

  it('the draw total limit refuses with DRAW_LIMIT_EXCEEDED and what is left', async () => {
    const drawId = await insertDraw(h.db, world.lotteryId, { status: 'OPEN', openOffset: '-1 hour', cutoffOffset: '1 hour', totalLimit: 3000n });
    expect((await sell(s.sellerA, saleOf(drawId, [single(1, '2000')]))).statusCode).toBe(201);
    const response = await sell(s.sellerA, saleOf(drawId, [single(2, '1500')]));
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: { code: 'DRAW_LIMIT_EXCEEDED', available: '1000' } });
  });

  it('when a line limit and the draw total both fail, LIMIT_EXCEEDED carries drawAvailable too', async () => {
    const drawId = await insertDraw(h.db, world.lotteryId, { status: 'OPEN', openOffset: '-1 hour', cutoffOffset: '1 hour', totalLimit: 1000n });
    const response = await sell(s.sellerA, saleOf(drawId, [single(1, '2100')]));
    expect(response.json()).toEqual({ error: { code: 'LIMIT_EXCEEDED', lines: [{ lineIndex: 0, keyId: 'SINGLE:001', available: '2000' }], drawAvailable: '1000' } });
  });

  it('an admin override applies to the next sale', async () => {
    await call(h.app, 'PUT', `/api/draws/${world.liveDrawId}/limits/keys`, s.admin, { betType: 'SINGLE', numbers: [1], limit: '5000' });
    expect((await sell(s.sellerA, saleOf(world.liveDrawId, [single(1, '4500')]))).statusCode).toBe(201);
  });
});

describe('sale window (D-3, invariant 2)', () => {
  it('a draw whose cut-off has passed refuses the sale with CUTOFF_PASSED, even while still OPEN', async () => {
    const drawId = await insertDraw(h.db, world.lotteryId, { status: 'OPEN', openOffset: '-2 hours', cutoffOffset: '-1 second' });
    const response = await sell(s.sellerA, saleOf(drawId, [single(1, '100')]));
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: { code: 'CUTOFF_PASSED' } });
  });

  it('a DRAFT draw, a draw not open yet, and a draw closed early refuse with DRAW_NOT_OPEN', async () => {
    const draft = await insertDraw(h.db, world.lotteryId, { status: 'DRAFT', openOffset: '-1 hour', cutoffOffset: '1 hour' });
    const notYet = await insertDraw(h.db, world.lotteryId, { status: 'OPEN', openOffset: '1 hour', cutoffOffset: '2 hours' });
    for (const drawId of [draft, notYet]) {
      expect((await sell(s.sellerA, saleOf(drawId, [single(1, '100')]))).json()).toEqual({ error: { code: 'DRAW_NOT_OPEN' } });
    }
    expect((await call(h.app, 'POST', `/api/draws/${world.liveDrawId}/close`, s.admin)).statusCode).toBe(200);
    expect((await sell(s.sellerA, saleOf(world.liveDrawId, [single(1, '100')]))).json()).toEqual({ error: { code: 'DRAW_NOT_OPEN' } });
  });

  it('GET /api/sell/draws lists only draws on sale now, with the server time for countdowns', async () => {
    await insertDraw(h.db, world.lotteryId, { status: 'OPEN', openOffset: '-2 hours', cutoffOffset: '-1 second' });
    await insertDraw(h.db, world.lotteryId, { status: 'DRAFT', openOffset: '-1 hour', cutoffOffset: '1 hour' });
    const before = await dbNow(h.db);
    const body = (await call(h.app, 'GET', '/api/sell/draws', s.sellerA)).json();
    expect(body.draws.map((d: { id: string }) => d.id)).toEqual([world.liveDrawId]);
    expect(body.upcoming).toEqual([]);
    expectBetween(body.serverNow, before, await dbNow(h.db));
  });

  it('GET /api/sell/draws lists opened draws before their opening time as upcoming, soonest first, and never as on sale', async () => {
    const later = await insertDraw(h.db, world.lotteryId, { status: 'OPEN', openOffset: '3 hours', cutoffOffset: '4 hours' });
    const sooner = await insertDraw(h.db, world.lotteryId, { status: 'OPEN', openOffset: '1 hour', cutoffOffset: '5 hours' });
    await insertDraw(h.db, world.lotteryId, { status: 'DRAFT', openOffset: '1 hour', cutoffOffset: '2 hours' });
    await insertDraw(h.db, world.lotteryId, { status: 'OPEN', openOffset: '-2 hours', cutoffOffset: '-1 second' });
    const body = (await call(h.app, 'GET', '/api/sell/draws', s.sellerA)).json();
    expect(body.draws.map((d: { id: string }) => d.id)).toEqual([world.liveDrawId]);
    expect(body.upcoming.map((d: { id: string }) => d.id)).toEqual([sooner, later]);
    expect(body.upcoming[0].status).toBe('OPEN');
    // Still not sellable until the opening time (D-3).
    expect((await sell(s.sellerA, saleOf(sooner, [single(1, '100')]))).json()).toEqual({ error: { code: 'DRAW_NOT_OPEN' } });
  });
});

describe('idempotency (invariant 3)', () => {
  it('the same key sent twice gives the same ticket once (200 replay) and counts once', async () => {
    const body = saleOf(world.liveDrawId, [single(1, '500')]);
    const first = await sell(s.sellerA, body);
    const second = await sell(s.sellerA, body);
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(200);
    expect(second.json().replayed).toBe(true);
    expect(second.json().ticket).toEqual(first.json().ticket);
    const usage = (await call(h.app, 'GET', `/api/draws/${world.liveDrawId}/limits`, s.admin)).json();
    expect(usage.total.consumed).toBe('500');
  });

  it('parallel retries with one key produce exactly one ticket', async () => {
    const body = saleOf(world.liveDrawId, [single(1, '500')]);
    const responses = await Promise.all(Array.from({ length: 8 }, () => sell(s.sellerA, body)));
    expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 200, 200, 200, 200, 200, 200, 201]);
    expect(new Set(responses.map((r) => r.json().ticket.code)).size).toBe(1);
    const count = await h.db.selectFrom('ticket').select((eb) => eb.fn.countAll<bigint>().as('n')).executeTakeFirstOrThrow();
    expect(count.n).toBe(1n);
  });

  it("a key already used by another seller does not return that seller's ticket", async () => {
    const body = saleOf(world.liveDrawId, [single(1, '500')]);
    await sell(s.sellerA, body);
    const response = await sell(s.sellerB, body);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: { code: 'INVALID_REQUEST', issues: ['idempotencyKey'] } });
  });
});

describe('my sales (S3)', () => {
  it("lists the seller's own tickets for a draw with totals, and the draws they sold in", async () => {
    await sell(s.sellerA, saleOf(world.liveDrawId, [single(1, '500')]));
    await sell(s.sellerA, saleOf(world.liveDrawId, [single(2, '300'), single(3, '100')]));
    await sell(s.sellerB, saleOf(world.liveDrawId, [single(4, '900')]));
    const mine = (await call(h.app, 'GET', `/api/my/tickets?drawId=${world.liveDrawId}`, s.sellerA)).json();
    expect(mine.totals).toEqual({ tickets: 2, totalStake: '900', totalPrize: '0', totalCommission: '0', cancelled: 0 });
    expect(mine.tickets.every((t: { seller: { id: string } }) => t.seller.id === world.sellerIds[0])).toBe(true);
    const draws = (await call(h.app, 'GET', '/api/my/draws', s.sellerA)).json().draws;
    expect(draws.map((d: { id: string }) => d.id)).toEqual([world.liveDrawId]);
  });
});
