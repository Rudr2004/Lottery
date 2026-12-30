import { DEFAULT_SETTINGS } from '@lottery/rules-core';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkInvariants } from '../../src/services/invariants';
import { call, createHarness, insertDraw, loginAll, loginAs, PASSWORD, resetWorld, saleOf, type Sessions, type World } from './harness';

const h = createHarness();
afterAll(() => h.close());
let world: World;
let s: Sessions;
beforeEach(async () => {
  world = await resetWorld(h.db);
  s = await loginAll(h.app);
});
afterEach(async () => {
  const report = await checkInvariants(h.db, DEFAULT_SETTINGS);
  expect(report.violations).toEqual([]);
});

type Line = { betType: string; numbers: number[]; stake: string };
const single = (n: number, stake: string): Line => ({ betType: 'SINGLE', numbers: [n], stake });

async function sell(cookie: string, lines: Line[], drawId = world.liveDrawId) {
  const response = await call(h.app, 'POST', '/api/tickets', cookie, saleOf(drawId, lines));
  expect(response.statusCode, response.body).toBe(201);
  return response.json().ticket as { code: string; commission: string; cancellation: unknown; group: unknown };
}
const cancel = (cookie: string, code: string, reason?: string) => call(h.app, 'POST', `/api/tickets/${code}/cancel`, cookie, reason === undefined ? undefined : { reason });
const consumed = async (drawId = world.liveDrawId) =>
  (await h.db.selectFrom('draw_total_counter').select('consumed').where('draw_id', '=', drawId).executeTakeFirstOrThrow()).consumed;
const sellerId = async (username: string) => (await h.db.selectFrom('app_user').select('id').where('username', '=', username).executeTakeFirstOrThrow()).id;

async function makeManager(username = 'gerente.a') {
  const created = await call(h.app, 'POST', '/api/managers', s.admin, { displayName: 'Gerente A', username, password: PASSWORD });
  expect(created.statusCode, created.body).toBe(201);
  return { id: created.json().manager.id as string, cookie: await loginAs(h.app, username) };
}

describe('ticket cancellation (C-10)', () => {
  it('a seller cancels their own ticket: marked with who, when and why, stake back to the limits, out of the totals', async () => {
    const t = await sell(s.sellerA, [single(7, '500')]);
    expect(await consumed()).toBe(500n);
    const response = await cancel(s.sellerA, t.code, 'Cliente cambió de idea');
    expect(response.statusCode, response.body).toBe(200);
    const view = response.json().ticket;
    expect(view.cancellation).toMatchObject({ by: { displayName: expect.any(String) }, reason: 'Cliente cambió de idea' });
    expect(await consumed()).toBe(0n);
    const key = await h.db.selectFrom('limit_counter').select('consumed').where('draw_id', '=', world.liveDrawId).executeTakeFirstOrThrow();
    expect(key.consumed).toBe(0n);

    const mine = (await call(h.app, 'GET', `/api/my/tickets?drawId=${world.liveDrawId}`, s.sellerA)).json();
    expect(mine.totals).toMatchObject({ tickets: 0, totalStake: '0', cancelled: 1 });
    expect(mine.tickets).toHaveLength(1);
    const watch = (await call(h.app, 'GET', `/api/draws/${world.liveDrawId}/watch`, s.admin)).json();
    expect(watch).toMatchObject({ tickets: 0, sales: '0' });
    const report = (await call(h.app, 'GET', `/api/draws/${world.liveDrawId}/report`, s.admin)).json();
    expect(report.total).toMatchObject({ tickets: 0, sales: '0' });
  });

  it('refuses twice, another seller, after 10 minutes for a seller, and after the cut-off for anyone', async () => {
    const t = await sell(s.sellerA, [single(7, '500')]);
    expect((await cancel(s.sellerB, t.code)).json()).toEqual({ error: { code: 'FORBIDDEN' } });
    expect((await cancel(s.sellerA, t.code)).statusCode).toBe(200);
    expect((await cancel(s.sellerA, t.code)).json()).toEqual({ error: { code: 'ALREADY_CANCELLED' } });

    // Pretend the second ticket was sold 11 minutes ago: the seller is too late, an admin is not.
    const late = await sell(s.sellerA, [single(8, '500')]);
    await sql`ALTER TABLE ticket DISABLE TRIGGER USER`.execute(h.db);
    await sql`UPDATE ticket SET sold_at = clock_timestamp() - interval '11 minutes' WHERE code = ${late.code}`.execute(h.db);
    await sql`ALTER TABLE ticket ENABLE TRIGGER USER`.execute(h.db);
    expect((await cancel(s.sellerA, late.code)).json()).toEqual({ error: { code: 'CANCEL_WINDOW_PASSED' } });
    expect((await cancel(s.admin, late.code)).statusCode).toBe(200);

    const closed = await sell(s.sellerA, [single(9, '500')]);
    await call(h.app, 'POST', `/api/draws/${world.liveDrawId}/close`, s.admin);
    expect((await cancel(s.admin, closed.code)).json()).toEqual({ error: { code: 'CUTOFF_PASSED' } });
  });

  it('a cancelled ticket wins nothing and cannot be paid; results count only standing tickets', async () => {
    const keep = await sell(s.sellerA, [single(1, '100')]);
    const void_ = await sell(s.sellerA, [single(1, '500')]);
    expect((await cancel(s.sellerA, void_.code)).statusCode).toBe(200);
    await call(h.app, 'POST', `/api/draws/${world.liveDrawId}/close`, s.admin);
    const entered = await call(h.app, 'PUT', `/api/draws/${world.liveDrawId}/results`, s.admin, { results: [1, 2, 3] });
    expect(entered.statusCode, entered.body).toBe(200);
    expect(entered.json().summary).toMatchObject({ tickets: 1, winningTickets: 1, totalSales: '100', totalPayout: '6000' });
    expect((await call(h.app, 'POST', `/api/tickets/${void_.code}/pay`, s.sellerA)).json()).toEqual({ error: { code: 'TICKET_CANCELLED' } });
    expect((await call(h.app, 'POST', `/api/tickets/${keep.code}/pay`, s.sellerA)).statusCode).toBe(200);
  });
});

describe('seller commission', () => {
  it('admin sets a rate; each ticket keeps the commission of its sale; reports add it up', async () => {
    const a = await sellerId('vendedor.a');
    const patched = await call(h.app, 'PATCH', `/api/sellers/${a}`, s.admin, { commissionBp: 333 });
    expect(patched.statusCode, patched.body).toBe(200);
    expect(patched.json().seller).toMatchObject({ commissionBp: 333, active: true });

    const first = await sell(s.sellerA, [single(4, '1500')]);
    expect(first.commission).toBe('49'); // 3.33 % of RD$15 = 49.95 centavos, rounded down
    await call(h.app, 'PATCH', `/api/sellers/${a}`, s.admin, { commissionBp: 500 });
    const second = await sell(s.sellerA, [single(5, '1000')]);
    expect(second.commission).toBe('50');
    expect((await call(h.app, 'GET', `/api/tickets/${first.code}`, s.admin)).json().ticket.commission).toBe('49');

    const report = (await call(h.app, 'GET', `/api/draws/${world.liveDrawId}/report`, s.admin)).json();
    expect(report.total.commission).toBe('99');
    expect((await call(h.app, 'GET', `/api/my/tickets?drawId=${world.liveDrawId}`, s.sellerA)).json().totals.totalCommission).toBe('99');
    expect((await call(h.app, 'PATCH', `/api/sellers/${a}`, s.admin, { commissionBp: 10_001 })).json().error.code).toBe('INVALID_REQUEST');
  });
});

describe('managers (C-12)', () => {
  it('admin creates a manager and assigns sellers; the manager sees their team and cancels its tickets', async () => {
    const manager = await makeManager();
    const a = await sellerId('vendedor.a');
    expect((await call(h.app, 'PATCH', `/api/sellers/${a}`, s.admin, { managerId: manager.id })).json().seller).toMatchObject({ managerId: manager.id, managerName: 'Gerente A' });
    expect((await call(h.app, 'GET', '/api/managers', s.admin)).json().managers).toEqual([expect.objectContaining({ id: manager.id, sellers: 1 })]);

    const mine = await sell(s.sellerA, [single(10, '300')]);
    const other = await sell(s.sellerB, [single(11, '200')]);
    const team = (await call(h.app, 'GET', `/api/team?drawId=${world.liveDrawId}`, manager.cookie)).json();
    expect(team.sellers).toHaveLength(1);
    expect(team.totals).toMatchObject({ tickets: 1, sales: '300' });
    expect(team.tickets.map((t: { code: string }) => t.code)).toEqual([mine.code]);

    expect((await cancel(manager.cookie, other.code)).json()).toEqual({ error: { code: 'FORBIDDEN' } });
    expect((await cancel(manager.cookie, mine.code)).statusCode).toBe(200);

    // A manager cannot sell, pay, print or use admin screens.
    expect((await call(h.app, 'POST', '/api/tickets', manager.cookie, saleOf(world.liveDrawId, [single(1, '100')]))).statusCode).toBe(403);
    expect((await call(h.app, 'POST', `/api/tickets/${other.code}/pay`, manager.cookie)).statusCode).toBe(403);
    expect((await call(h.app, 'POST', `/api/tickets/${other.code}/print`, manager.cookie)).statusCode).toBe(403);
    expect((await call(h.app, 'GET', '/api/sellers', manager.cookie)).statusCode).toBe(403);
    expect((await call(h.app, 'GET', '/api/team', s.sellerA)).statusCode).toBe(403);
  });

  it('only a manager can be put in charge of sellers', async () => {
    const a = await sellerId('vendedor.a');
    const b = await sellerId('vendedor.b');
    expect((await call(h.app, 'PATCH', `/api/sellers/${a}`, s.admin, { managerId: b })).json().error.code).toBe('NOT_FOUND');
  });
});

describe('several lotteries on one ticket (C-11)', () => {
  it('sells the same lines on every chosen draw at once, one ticket per draw sharing a group; a retry returns them all', async () => {
    const otherDraw = await insertDraw(h.db, world.lotteryId, { status: 'OPEN', openOffset: '-1 hour', cutoffOffset: '2 hours' });
    const body = { ...saleOf(world.liveDrawId, [single(20, '400')]), alsoDrawIds: [otherDraw] };
    const response = await call(h.app, 'POST', '/api/tickets', s.sellerA, body);
    expect(response.statusCode, response.body).toBe(201);
    const { ticket, tickets } = response.json();
    expect(tickets).toHaveLength(2);
    expect(ticket.code).toBe(tickets[0].code);
    expect(ticket.group.tickets.map((t: { code: string }) => t.code).sort()).toEqual(tickets.map((t: { code: string }) => t.code).sort());
    expect(await consumed()).toBe(400n);
    expect(await consumed(otherDraw)).toBe(400n);

    const retry = await call(h.app, 'POST', '/api/tickets', s.sellerA, body);
    expect(retry.statusCode).toBe(200);
    expect(retry.json().tickets.map((t: { code: string }) => t.code)).toEqual(tickets.map((t: { code: string }) => t.code));
  });

  it('is all or nothing: if one draw cannot sell, no ticket is sold', async () => {
    const closedDraw = await insertDraw(h.db, world.lotteryId, { status: 'CLOSED', openOffset: '-2 hours', cutoffOffset: '-1 hour' });
    const response = await call(h.app, 'POST', '/api/tickets', s.sellerA, { ...saleOf(world.liveDrawId, [single(20, '400')]), alsoDrawIds: [closedDraw] });
    expect(response.statusCode).toBe(409);
    expect(await consumed()).toBe(0n);
  });
});
