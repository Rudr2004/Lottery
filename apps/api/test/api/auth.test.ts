import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PASSWORD, call, createHarness, loginAs, resetWorld, type World } from './harness';

const h = createHarness();
afterAll(() => h.close());
let world: World;
beforeEach(async () => {
  world = await resetWorld(h.db);
});

const loginRaw = (username: string, password: string) => h.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });

describe('login (C1, U-4)', () => {
  it('sets an httpOnly session cookie and returns the user with role and branch', async () => {
    const response = await loginRaw('vendedor.a', PASSWORD);
    expect(response.statusCode).toBe(200);
    const cookie = response.cookies.find((c) => c.name === 'lottery_session')!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe('Lax');
    expect(response.json().user).toMatchObject({ username: 'vendedor.a', displayName: 'Vendedor A', role: 'SELLER', language: 'es', branch: { id: world.branchId, code: 'SUC-01' } });
  });

  it('a wrong password and an unknown username give the same generic AUTH_INVALID', async () => {
    const wrong = await loginRaw('vendedor.a', 'nope');
    const unknown = await loginRaw('nobody', 'nope');
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json()).toEqual({ error: { code: 'AUTH_INVALID' } });
    expect(unknown.json()).toEqual(wrong.json());
  });

  it('usernames are case-insensitive', async () => {
    expect((await loginRaw('Vendedor.A', PASSWORD)).statusCode).toBe(200);
  });

  it('a deactivated seller cannot log in (SELLER_INACTIVE, only with the right password)', async () => {
    const admin = await loginAs(h.app, 'admin');
    await call(h.app, 'PATCH', `/api/sellers/${world.sellerIds[0]}`, admin, { active: false });
    expect((await loginRaw('vendedor.a', PASSWORD)).json()).toEqual({ error: { code: 'SELLER_INACTIVE' } });
    expect((await loginRaw('vendedor.a', 'nope')).json()).toEqual({ error: { code: 'AUTH_INVALID' } });
  });

  it('malformed login input is INVALID_REQUEST', async () => {
    const response = await h.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'x' } });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('INVALID_REQUEST');
  });
});

describe('session', () => {
  it('GET /api/me returns the user; without a session it is UNAUTHENTICATED', async () => {
    const cookie = await loginAs(h.app, 'admin');
    expect((await call(h.app, 'GET', '/api/me', cookie)).json().user).toMatchObject({ username: 'admin', role: 'ADMIN', branch: null });
    const anonymous = await call(h.app, 'GET', '/api/me');
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toEqual({ error: { code: 'UNAUTHENTICATED' } });
  });

  it('logout ends the session', async () => {
    const cookie = await loginAs(h.app, 'admin');
    await call(h.app, 'POST', '/api/auth/logout', cookie);
    expect((await call(h.app, 'GET', '/api/me', cookie)).statusCode).toBe(401);
  });

  it('deactivating a logged-in seller takes effect on their next request (Q12)', async () => {
    const admin = await loginAs(h.app, 'admin');
    const seller = await loginAs(h.app, 'vendedor.a');
    await call(h.app, 'PATCH', `/api/sellers/${world.sellerIds[0]}`, admin, { active: false });
    const response = await call(h.app, 'GET', '/api/me', seller);
    expect([401, 403]).toContain(response.statusCode);
    await call(h.app, 'PATCH', `/api/sellers/${world.sellerIds[0]}`, admin, { active: true });
    expect((await call(h.app, 'GET', '/api/me', seller)).statusCode).toBe(401); // the old session is gone
  });

  it('a forged or expired cookie is simply not a session', async () => {
    expect((await call(h.app, 'GET', '/api/me', 'lottery_session=forged')).statusCode).toBe(401);
  });

  it('the language choice is saved per user and survives a new login (C2)', async () => {
    const cookie = await loginAs(h.app, 'vendedor.b');
    expect((await call(h.app, 'PUT', '/api/me/language', cookie, { language: 'en' })).json()).toEqual({ language: 'en' });
    const again = await loginAs(h.app, 'vendedor.b');
    expect((await call(h.app, 'GET', '/api/me', again)).json().user.language).toBe('en');
    expect((await call(h.app, 'PUT', '/api/me/language', cookie, { language: 'fr' })).json().error.code).toBe('INVALID_REQUEST');
  });
});
