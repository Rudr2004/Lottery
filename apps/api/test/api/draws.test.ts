import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { call, createHarness, dbNow, drawInput, loginAll, resetWorld, saleOf, type Sessions, type World } from './harness';

const h = createHarness();
afterAll(() => h.close());
let world: World;
let s: Sessions;
let now: number;
beforeEach(async () => {
  world = await resetWorld(h.db);
  s = await loginAll(h.app);
  now = await dbNow(h.db);
});

const createDraw = (body: unknown) => call(h.app, 'POST', '/api/draws', s.admin, body);
const single = (n: number, stake: string) => ({ betType: 'SINGLE', numbers: [n], stake });

describe('draws: create and edit (A2)', () => {
  it('creates a DRAFT draw with every payout and limit, money and multipliers as strings', async () => {
    const response = await createDraw(drawInput(now, world.lotteryId));
    expect(response.statusCode, response.body).toBe(201);
    const { draw } = response.json();
    expect(draw).toMatchObject({
      status: 'DRAFT',
      lottery: { id: world.lotteryId, name: 'Lotería Demo' },
      payouts: {
        single: { first: '60', second: '8', third: '4' },
        pair: { firstSecond: '1000', firstThird: '1000', secondThird: '100' },
        triple: { all: '20000', twoOfThree: '100', twoOfThreeEnabled: true },
      },
      defaultLimits: { SINGLE: '2000', PAIR: '2000', TRIPLE: '2000' },
      total: { limit: '5000000', consumed: '0', available: '5000000' },
      results: null,
    });
    // Times are stored and returned in UTC (T-1); the -04:00 input is the same instant.
    expect(new Date(draw.openAt).toISOString()).toBe(draw.openAt);
    expect(new Date(draw.openAt).getTime()).toBe(new Date(drawInput(now, world.lotteryId).openAt).getTime());
  });

  it('refuses a bad schedule (INVALID_SCHEDULE), bad payouts (INVALID_PAYOUT) and bad limits (INVALID_LIMIT)', async () => {
    const cutoffBeforeOpen = drawInput(now, world.lotteryId, { openInMinutes: 60, cutoffInMinutes: 30, drawInMinutes: 90 });
    const drawBeforeCutoff = drawInput(now, world.lotteryId, { openInMinutes: 60, cutoffInMinutes: 120, drawInMinutes: 110 });
    expect((await createDraw(cutoffBeforeOpen)).json()).toEqual({ error: { code: 'INVALID_SCHEDULE' } });
    expect((await createDraw(drawBeforeCutoff)).json()).toEqual({ error: { code: 'INVALID_SCHEDULE' } });
    // cutoff = draw time is allowed (D-1: cutoff_at <= draw_at).
    expect((await createDraw(drawInput(now, world.lotteryId, { cutoffInMinutes: 120, drawInMinutes: 120 }))).statusCode).toBe(201);

    const zeroPayout = drawInput(now, world.lotteryId);
    zeroPayout.payouts.single.first = '0';
    expect((await createDraw(zeroPayout)).json()).toEqual({ error: { code: 'INVALID_PAYOUT' } });

    const centavoLimit = drawInput(now, world.lotteryId);
    centavoLimit.defaultLimits.PAIR = '2050';
    expect((await createDraw(centavoLimit)).json()).toEqual({ error: { code: 'INVALID_LIMIT' } });
    const zeroTotal = { ...drawInput(now, world.lotteryId), totalLimit: '0' };
    expect((await createDraw(zeroTotal)).json()).toEqual({ error: { code: 'INVALID_LIMIT' } });
  });

  it('times without an offset, or with fractions of a second, are refused', async () => {
    const noOffset = { ...drawInput(now, world.lotteryId), openAt: '2026-12-29T08:00:00' };
    expect((await createDraw(noOffset)).json().error.code).toBe('INVALID_REQUEST');
    const fractional = drawInput(now, world.lotteryId);
    fractional.openAt = fractional.openAt.replace(/:(\d\d)-04:00$/, ':$1.500-04:00');
    expect((await createDraw(fractional)).json()).toEqual({ error: { code: 'INVALID_SCHEDULE' } });
  });

  it('an unknown lottery is NOT_FOUND', async () => {
    expect((await createDraw(drawInput(now, crypto.randomUUID()))).json()).toEqual({ error: { code: 'NOT_FOUND' } });
  });

  it('edits everything while DRAFT; once OPEN the configuration is PAYOUTS_LOCKED', async () => {
    const { draw } = (await createDraw(drawInput(now, world.lotteryId))).json();
    const edited = drawInput(now, world.lotteryId, { openInMinutes: 10, cutoffInMinutes: 100, drawInMinutes: 110 });
    edited.payouts.single.first = '70';
    edited.totalLimit = '1000000';
    const updated = await call(h.app, 'PUT', `/api/draws/${draw.id}`, s.admin, edited);
    expect(updated.statusCode, updated.body).toBe(200);
    expect(updated.json().draw).toMatchObject({ payouts: { single: { first: '70' } }, total: { limit: '1000000' } });

    expect((await call(h.app, 'POST', `/api/draws/${draw.id}/open`, s.admin)).json().draw.status).toBe('OPEN');
    const locked = await call(h.app, 'PUT', `/api/draws/${draw.id}`, s.admin, edited);
    expect(locked.statusCode).toBe(409);
    expect(locked.json()).toEqual({ error: { code: 'PAYOUTS_LOCKED' } });
  });

  it('D-8: an opened draw keeps its times editable until its opening time; then they are SCHEDULE_LOCKED', async () => {
    const times = (openInMinutes: number, cutoffInMinutes: number, drawInMinutes: number) => {
      const { openAt, cutoffAt, drawAt } = drawInput(now, world.lotteryId, { openInMinutes, cutoffInMinutes, drawInMinutes });
      return { openAt, cutoffAt, drawAt };
    };
    const schedule = (id: string, body: unknown) => call(h.app, 'PUT', `/api/draws/${id}/schedule`, s.admin, body);
    const { draw } = (await createDraw(drawInput(now, world.lotteryId, { openInMinutes: 180, cutoffInMinutes: 300, drawInMinutes: 310 }))).json();
    expect((await call(h.app, 'POST', `/api/draws/${draw.id}/open`, s.admin)).json().draw.status).toBe('OPEN');
    // Not on sale before its opening time.
    expect((await call(h.app, 'POST', '/api/tickets', s.sellerA, saleOf(draw.id, [single(1, '100')]))).json()).toEqual({ error: { code: 'DRAW_NOT_OPEN' } });

    // Bad edits change nothing.
    expect((await schedule(draw.id, times(60, 30, 90))).json()).toEqual({ error: { code: 'INVALID_SCHEDULE' } });
    expect((await schedule(draw.id, times(-120, -1, 10))).json()).toEqual({ error: { code: 'CUTOFF_PASSED' } });
    expect((await schedule(draw.id, { ...times(10, 60, 70), payouts: draw.payouts })).json().error.code).toBe('INVALID_REQUEST'); // times only
    expect((await call(h.app, 'GET', `/api/draws/${draw.id}`, s.admin)).json().draw.openAt).toBe(draw.openAt);

    // Open it now instead: the cut-off may be shortened too. Payouts and status are untouched.
    const moved = await schedule(draw.id, times(-1, 60, 70));
    expect(moved.statusCode, moved.body).toBe(200);
    expect(moved.json().draw).toMatchObject({ status: 'OPEN', payouts: draw.payouts });
    expect(new Date(moved.json().draw.cutoffAt).getTime()).toBe(new Date(times(-1, 60, 70).cutoffAt).getTime());
    expect((await call(h.app, 'POST', '/api/tickets', s.sellerA, saleOf(draw.id, [single(1, '100')]))).statusCode).toBe(201);

    // Sales have started: locked, even with a valid schedule.
    const locked = await schedule(draw.id, times(-1, 120, 130));
    expect(locked.statusCode).toBe(409);
    expect(locked.json()).toEqual({ error: { code: 'SCHEDULE_LOCKED' } });
    expect((await call(h.app, 'POST', `/api/draws/${draw.id}/close`, s.admin)).statusCode).toBe(200);
    expect((await schedule(draw.id, times(-1, 120, 130))).json()).toEqual({ error: { code: 'SCHEDULE_LOCKED' } });
  });

  it('D-8: a DRAFT can change its times through the same endpoint; unknown draws are NOT_FOUND', async () => {
    const { draw } = (await createDraw(drawInput(now, world.lotteryId))).json();
    const { openAt, cutoffAt, drawAt } = drawInput(now, world.lotteryId, { openInMinutes: 30, cutoffInMinutes: 90, drawInMinutes: 95 });
    const moved = await call(h.app, 'PUT', `/api/draws/${draw.id}/schedule`, s.admin, { openAt, cutoffAt, drawAt });
    expect(moved.statusCode, moved.body).toBe(200);
    expect(moved.json().draw.status).toBe('DRAFT');
    expect(new Date(moved.json().draw.openAt).getTime()).toBe(new Date(openAt).getTime());
    expect((await call(h.app, 'PUT', `/api/draws/${crypto.randomUUID()}/schedule`, s.admin, { openAt, cutoffAt, drawAt })).json()).toEqual({ error: { code: 'NOT_FOUND' } });
  });

  it('lists draws by local date (America/Santo_Domingo) and reads one', async () => {
    const all = (await call(h.app, 'GET', '/api/draws', s.admin)).json().draws;
    expect(all).toHaveLength(2);
    const seeded = (await call(h.app, 'GET', '/api/draws?date=2026-01-15', s.admin)).json().draws;
    expect(seeded.map((d: { id: string }) => d.id)).toEqual([world.drawId]);
    expect((await call(h.app, 'GET', '/api/draws?date=2026-01-16', s.admin)).json().draws).toEqual([]);
    expect((await call(h.app, 'GET', '/api/draws?date=15-01-2026', s.admin)).json().error.code).toBe('INVALID_REQUEST');
    const one = (await call(h.app, 'GET', `/api/draws/${world.drawId}`, s.admin)).json().draw;
    // The seed draw: 08:00 / 12:50 / 13:00 local = 12:00 / 16:50 / 17:00 UTC.
    expect(one).toMatchObject({ openAt: '2026-01-15T12:00:00.000Z', cutoffAt: '2026-01-15T16:50:00.000Z', drawAt: '2026-01-15T17:00:00.000Z' });
    expect((await call(h.app, 'GET', `/api/draws/${crypto.randomUUID()}`, s.admin)).json()).toEqual({ error: { code: 'NOT_FOUND' } });
  });
});

describe('draw status (D-2, D-4, invariant 6)', () => {
  it('Open, then Close early; status only moves forward', async () => {
    const { draw } = (await createDraw(drawInput(now, world.lotteryId))).json();
    const opened = (await call(h.app, 'POST', `/api/draws/${draw.id}/open`, s.admin)).json().draw;
    expect(opened.status).toBe('OPEN');
    expect(opened.openedAt).not.toBeNull();
    expect((await call(h.app, 'POST', `/api/draws/${draw.id}/open`, s.admin)).json()).toEqual({ error: { code: 'INVALID_STATE_TRANSITION' } });
    const closed = (await call(h.app, 'POST', `/api/draws/${draw.id}/close`, s.admin)).json().draw;
    expect(closed.status).toBe('CLOSED');
    expect(closed.closedAt).not.toBeNull();
    expect((await call(h.app, 'POST', `/api/draws/${draw.id}/open`, s.admin)).json()).toEqual({ error: { code: 'INVALID_STATE_TRANSITION' } });
    expect((await call(h.app, 'POST', `/api/draws/${draw.id}/close`, s.admin)).json()).toEqual({ error: { code: 'INVALID_STATE_TRANSITION' } });
  });

  it('closing a DRAFT draw is refused', async () => {
    expect((await call(h.app, 'POST', `/api/draws/${world.drawId}/close`, s.admin)).json()).toEqual({ error: { code: 'INVALID_STATE_TRANSITION' } });
  });

  it('a draw whose cut-off has passed cannot be opened (CUTOFF_PASSED; no cut-off extension either)', async () => {
    // The seed draw is on 2026-01-15, long past.
    expect((await call(h.app, 'POST', `/api/draws/${world.drawId}/open`, s.admin)).json()).toEqual({ error: { code: 'CUTOFF_PASSED' } });
  });
});

describe('delete a draft (D-9)', () => {
  const deleteDraw = (id: string) => call(h.app, 'DELETE', `/api/draws/${id}`, s.admin);

  it('deletes a DRAFT draw with its counters (a per-number limit set as a draft included); it is gone everywhere', async () => {
    const { draw } = (await createDraw(drawInput(now, world.lotteryId))).json();
    await call(h.app, 'PUT', `/api/draws/${draw.id}/limits/keys`, s.admin, { betType: 'SINGLE', numbers: [7], limit: '500' });

    const response = await deleteDraw(draw.id);
    expect(response.statusCode, response.body).toBe(204);
    expect(response.body).toBe('');
    expect((await call(h.app, 'GET', `/api/draws/${draw.id}`, s.admin)).json()).toEqual({ error: { code: 'NOT_FOUND' } });
    const listed = (await call(h.app, 'GET', '/api/draws', s.admin)).json().draws as { id: string }[];
    expect(listed.map((d) => d.id)).not.toContain(draw.id);
    expect(await h.db.selectFrom('draw_total_counter').select('draw_id').where('draw_id', '=', draw.id).execute()).toEqual([]);
    expect(await h.db.selectFrom('limit_counter').select('draw_id').where('draw_id', '=', draw.id).execute()).toEqual([]);
    // Deleting it again, or any unknown draw, is NOT_FOUND.
    expect((await deleteDraw(draw.id)).json()).toEqual({ error: { code: 'NOT_FOUND' } });
  });

  it('an opened draw (before its opening time or on sale) and a closed one are DRAW_NOT_DELETABLE and stay unchanged', async () => {
    const { draw } = (await createDraw(drawInput(now, world.lotteryId))).json();
    await call(h.app, 'POST', `/api/draws/${draw.id}/open`, s.admin);
    await call(h.app, 'POST', '/api/tickets', s.sellerA, saleOf(world.liveDrawId, [single(3, '100')]));

    for (const id of [draw.id, world.liveDrawId]) {
      const refused = await deleteDraw(id);
      expect(refused.statusCode).toBe(409);
      expect(refused.json()).toEqual({ error: { code: 'DRAW_NOT_DELETABLE' } });
      expect((await call(h.app, 'GET', `/api/draws/${id}`, s.admin)).json().draw.status).toBe('OPEN');
    }
    await call(h.app, 'POST', `/api/draws/${world.liveDrawId}/close`, s.admin);
    expect((await deleteDraw(world.liveDrawId)).json()).toEqual({ error: { code: 'DRAW_NOT_DELETABLE' } });
    expect((await call(h.app, 'GET', `/api/draws/${world.liveDrawId}/report`, s.admin)).json().total.tickets).toBe(1);
  });
});

describe('limits (A3, L-5..L-7)', () => {
  const limitsUrl = () => `/api/draws/${world.liveDrawId}/limits`;

  it('usage table: one row per key sold, with limit, consumed, available and % used; total and defaults', async () => {
    await call(h.app, 'POST', '/api/tickets', s.sellerA, saleOf(world.liveDrawId, [single(1, '1500'), { betType: 'PAIR', numbers: [2, 3], stake: '500' }]));
    const usage = (await call(h.app, 'GET', limitsUrl(), s.admin)).json();
    expect(usage).toMatchObject({ drawId: world.liveDrawId, status: 'OPEN', total: { limit: '5000000', consumed: '2000', available: '4998000' }, defaultLimits: { SINGLE: '2000', PAIR: '2000', TRIPLE: '2000' } });
    expect(usage.keys).toEqual(
      expect.arrayContaining([
        { keyId: 'SINGLE:001', betType: 'SINGLE', numbers: [1], limit: '2000', consumed: '1500', available: '500', percentUsed: 75, isOverride: false },
        { keyId: 'PAIR:002-003', betType: 'PAIR', numbers: [2, 3], limit: '2000', consumed: '500', available: '1500', percentUsed: 25, isOverride: false },
      ]),
    );
  });

  it('an override can be set on a key not sold yet, raised any time, and lowered down to what is sold but not below', async () => {
    await call(h.app, 'PUT', `${limitsUrl()}/keys`, s.admin, { betType: 'TRIPLE', numbers: [9, 1, 5], limit: '10000' });
    let usage = (await call(h.app, 'GET', limitsUrl(), s.admin)).json();
    expect(usage.keys).toEqual([expect.objectContaining({ keyId: 'TRIPLE:001-005-009', limit: '10000', consumed: '0', isOverride: true })]);

    await call(h.app, 'POST', '/api/tickets', s.sellerA, saleOf(world.liveDrawId, [single(1, '1500')]));
    const below = await call(h.app, 'PUT', `${limitsUrl()}/keys`, s.admin, { betType: 'SINGLE', numbers: [1], limit: '1400' });
    expect(below.statusCode).toBe(409);
    expect(below.json()).toEqual({ error: { code: 'LIMIT_BELOW_CONSUMED', consumed: '1500' } });

    const atSold = await call(h.app, 'PUT', `${limitsUrl()}/keys`, s.admin, { betType: 'SINGLE', numbers: [1], limit: '1500' });
    expect(atSold.statusCode, atSold.body).toBe(200);
    usage = atSold.json();
    expect(usage.keys).toEqual(expect.arrayContaining([expect.objectContaining({ keyId: 'SINGLE:001', limit: '1500', available: '0', isOverride: true })]));

    const raised = await call(h.app, 'PUT', `${limitsUrl()}/keys`, s.admin, { betType: 'SINGLE', numbers: [1], limit: '9000' });
    expect(raised.json().keys).toEqual(expect.arrayContaining([expect.objectContaining({ keyId: 'SINGLE:001', limit: '9000' })]));
  });

  it('a limit that is not whole pesos ≥ RD$1 is INVALID_LIMIT; bad numbers are refused with the line code', async () => {
    expect((await call(h.app, 'PUT', `${limitsUrl()}/keys`, s.admin, { betType: 'SINGLE', numbers: [1], limit: '150' })).json()).toEqual({ error: { code: 'INVALID_LIMIT' } });
    expect((await call(h.app, 'PUT', `${limitsUrl()}/keys`, s.admin, { betType: 'SINGLE', numbers: [1], limit: '0' })).json()).toEqual({ error: { code: 'INVALID_LIMIT' } });
    expect((await call(h.app, 'PUT', `${limitsUrl()}/keys`, s.admin, { betType: 'PAIR', numbers: [4, 4], limit: '500' })).json()).toEqual({ error: { code: 'DUPLICATE_NUMBERS' } });
    expect((await call(h.app, 'PUT', `${limitsUrl()}/keys`, s.admin, { betType: 'SINGLE', numbers: [0], limit: '500' })).json()).toEqual({ error: { code: 'INVALID_NUMBER' } });
  });

  it('changing a default applies to keys without an override, including keys already sold (Q7), never below what is sold', async () => {
    await call(h.app, 'POST', '/api/tickets', s.sellerA, saleOf(world.liveDrawId, [single(1, '1500'), single(2, '500')]));
    await call(h.app, 'PUT', `${limitsUrl()}/keys`, s.admin, { betType: 'SINGLE', numbers: [2], limit: '8000' });

    const below = await call(h.app, 'PUT', `${limitsUrl()}/defaults/SINGLE`, s.admin, { limit: '1000' });
    expect(below.json()).toEqual({ error: { code: 'LIMIT_BELOW_CONSUMED', consumed: '1500' } });

    const lowered = await call(h.app, 'PUT', `${limitsUrl()}/defaults/SINGLE`, s.admin, { limit: '1500' });
    expect(lowered.statusCode, lowered.body).toBe(200);
    const usage = lowered.json();
    expect(usage.defaultLimits.SINGLE).toBe('1500');
    expect(usage.keys).toEqual(
      expect.arrayContaining([expect.objectContaining({ keyId: 'SINGLE:001', limit: '1500' }), expect.objectContaining({ keyId: 'SINGLE:002', limit: '8000', isOverride: true })]),
    );
    // A key not sold yet gets the new default at its first sale.
    const over = await call(h.app, 'POST', '/api/tickets', s.sellerA, saleOf(world.liveDrawId, [single(3, '1600')]));
    expect(over.json()).toEqual({ error: { code: 'LIMIT_EXCEEDED', lines: [{ lineIndex: 0, keyId: 'SINGLE:003', available: '1500' }] } });
  });

  it('the draw total limit can be raised, and lowered to what is sold but not below', async () => {
    await call(h.app, 'POST', '/api/tickets', s.sellerA, saleOf(world.liveDrawId, [single(1, '1500')]));
    expect((await call(h.app, 'PUT', `${limitsUrl()}/total`, s.admin, { limit: '1400' })).json()).toEqual({ error: { code: 'LIMIT_BELOW_CONSUMED', consumed: '1500' } });
    expect((await call(h.app, 'PUT', `${limitsUrl()}/total`, s.admin, { limit: '1500' })).json().total).toEqual({ limit: '1500', consumed: '1500', available: '0' });
    expect((await call(h.app, 'PUT', `${limitsUrl()}/total`, s.admin, { limit: '9000000' })).json().total.limit).toBe('9000000');
  });

  it('limits cannot change once the draw is CLOSED (DRAW_NOT_OPEN)', async () => {
    await call(h.app, 'POST', `/api/draws/${world.liveDrawId}/close`, s.admin);
    expect((await call(h.app, 'PUT', `${limitsUrl()}/keys`, s.admin, { betType: 'SINGLE', numbers: [1], limit: '5000' })).json()).toEqual({ error: { code: 'DRAW_NOT_OPEN' } });
    expect((await call(h.app, 'PUT', `${limitsUrl()}/defaults/PAIR`, s.admin, { limit: '5000' })).json()).toEqual({ error: { code: 'DRAW_NOT_OPEN' } });
    expect((await call(h.app, 'PUT', `${limitsUrl()}/total`, s.admin, { limit: '9000000' })).json()).toEqual({ error: { code: 'DRAW_NOT_OPEN' } });
  });
});

describe('directory (A1, A4, A5)', () => {
  it('lotteries and branches: create, list, duplicate names/codes are ALREADY_EXISTS', async () => {
    const lottery = await call(h.app, 'POST', '/api/lotteries', s.admin, { name: 'Lotería Tarde' });
    expect(lottery.statusCode).toBe(201);
    expect((await call(h.app, 'POST', '/api/lotteries', s.admin, { name: 'Lotería Tarde' })).json()).toEqual({ error: { code: 'ALREADY_EXISTS' } });
    expect((await call(h.app, 'GET', '/api/lotteries', s.admin)).json().lotteries).toHaveLength(2);

    expect((await call(h.app, 'POST', '/api/branches', s.admin, { code: 'SUC-02', name: 'Sucursal Norte' })).statusCode).toBe(201);
    expect((await call(h.app, 'POST', '/api/branches', s.admin, { code: 'SUC-02', name: 'Otra' })).json()).toEqual({ error: { code: 'ALREADY_EXISTS' } });
    expect((await call(h.app, 'GET', '/api/branches', s.admin)).json().branches).toHaveLength(2);
  });

  it('sellers: create in a branch, log in, deactivate (cannot log in or sell; existing session ends), reactivate', async () => {
    const created = await call(h.app, 'POST', '/api/sellers', s.admin, { username: 'vendedor.c', displayName: 'Vendedor C', password: 'clave-c-123', branchId: world.branchId });
    expect(created.statusCode, created.body).toBe(201);
    const seller = created.json().seller;
    expect(seller).toMatchObject({ username: 'vendedor.c', displayName: 'Vendedor C', active: true, branchId: world.branchId, branchCode: 'SUC-01' });
    expect(seller.passwordHash).toBeUndefined();
    expect(JSON.stringify(created.json())).not.toMatch(/argon2/);

    const login = await h.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'vendedor.c', password: 'clave-c-123' } });
    const cookie = `lottery_session=${login.cookies.find((c) => c.name === 'lottery_session')!.value}`;
    expect((await call(h.app, 'POST', '/api/tickets', cookie, saleOf(world.liveDrawId, [single(1, '100')]))).statusCode).toBe(201);

    await call(h.app, 'PATCH', `/api/sellers/${seller.id}`, s.admin, { active: false });
    expect((await call(h.app, 'POST', '/api/tickets', cookie, saleOf(world.liveDrawId, [single(1, '100')]))).statusCode).toBe(401);

    const reactivated = await call(h.app, 'PATCH', `/api/sellers/${seller.id}`, s.admin, { active: true });
    expect(reactivated.json().seller.active).toBe(true);
    const relogin = await h.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'vendedor.c', password: 'clave-c-123' } });
    expect(relogin.statusCode).toBe(200);
  });

  it('a seller needs an existing branch; usernames are unique ignoring case', async () => {
    expect((await call(h.app, 'POST', '/api/sellers', s.admin, { username: 'x.y', displayName: 'X', password: 'password-1', branchId: crypto.randomUUID() })).json()).toEqual({ error: { code: 'NOT_FOUND' } });
    expect((await call(h.app, 'POST', '/api/sellers', s.admin, { username: 'VENDEDOR.A', displayName: 'X', password: 'password-1', branchId: world.branchId })).json()).toEqual({ error: { code: 'ALREADY_EXISTS' } });
  });
});
