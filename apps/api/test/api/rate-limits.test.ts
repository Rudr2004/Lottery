import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PASSWORD, call, createHarness, loginAs, resetWorld, saleOf, type World } from './harness';

// Default limits (5 failed logins, 10 unknown ticket codes per minute). A fresh app per test
// file means a fresh in-memory counter store; each test below uses its own usernames, addresses
// or sessions, so the tests do not share counters.
const h = createHarness();
afterAll(() => h.close());
let world: World;
beforeEach(async () => {
  world = await resetWorld(h.db);
});

const login = (username: string, password: string, remoteAddress = '10.0.0.1') =>
  h.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password }, remoteAddress });

describe('login rate limit (Q17): 5 failed attempts per minute per username + IP', () => {
  it('after 5 failures the 6th attempt is AUTH_RATE_LIMITED, even with the right password', async () => {
    for (let i = 0; i < 5; i++) {
      const response = await login('vendedor.a', 'wrong-password', '10.0.0.11');
      expect(response.json()).toEqual({ error: { code: 'AUTH_INVALID' } });
    }
    const blocked = await login('vendedor.a', PASSWORD, '10.0.0.11');
    expect(blocked.statusCode).toBe(429);
    const { error } = blocked.json();
    expect(error.code).toBe('AUTH_RATE_LIMITED');
    expect(error.retryAfterSeconds).toBeGreaterThan(0);
    expect(error.retryAfterSeconds).toBeLessThanOrEqual(60);
    expect(blocked.cookies.find((c) => c.name === 'lottery_session')).toBeUndefined();
  });

  it('the counter is per username and per IP address', async () => {
    for (let i = 0; i < 5; i++) await login('vendedor.b', 'wrong-password', '10.0.0.12');
    expect((await login('vendedor.b', PASSWORD, '10.0.0.12')).json().error.code).toBe('AUTH_RATE_LIMITED');
    // Same username from another address, and another username from the same address: unaffected.
    expect((await login('vendedor.b', PASSWORD, '10.0.0.13')).statusCode).toBe(200);
    expect((await login('admin', PASSWORD, '10.0.0.12')).statusCode).toBe(200);
    // Usernames are compared ignoring case and spaces, so a variant does not get a fresh counter.
    expect((await login(' VENDEDOR.B ', PASSWORD, '10.0.0.12')).json().error.code).toBe('AUTH_RATE_LIMITED');
  });

  it('unknown usernames are limited the same way', async () => {
    for (let i = 0; i < 5; i++) await login('nobody', 'x', '10.0.0.14');
    expect((await login('nobody', 'x', '10.0.0.14')).json().error.code).toBe('AUTH_RATE_LIMITED');
  });

  it('successful logins do not count; 4 failures then a success, then 1 more failure is still allowed', async () => {
    for (let i = 0; i < 8; i++) expect((await login('admin', PASSWORD, '10.0.0.15')).statusCode).toBe(200);
    for (let i = 0; i < 4; i++) await login('admin', 'wrong-password', '10.0.0.15');
    expect((await login('admin', PASSWORD, '10.0.0.15')).statusCode).toBe(200);
    expect((await login('admin', 'wrong-password', '10.0.0.15')).json().error.code).toBe('AUTH_INVALID');
    expect((await login('admin', PASSWORD, '10.0.0.15')).json().error.code).toBe('AUTH_RATE_LIMITED');
  });

  it('a burst of 20 parallel wrong guesses gets at most 5 password checks; the rest are refused unchecked', async () => {
    const responses = await Promise.all(Array.from({ length: 20 }, () => login('vendedor.a', 'wrong-password', '10.0.0.17')));
    const codes = responses.map((r) => r.json().error.code as string);
    expect(codes.filter((c) => c === 'AUTH_INVALID')).toHaveLength(5);
    expect(codes.filter((c) => c === 'AUTH_RATE_LIMITED')).toHaveLength(15);
    expect((await login('vendedor.a', PASSWORD, '10.0.0.17')).json().error.code).toBe('AUTH_RATE_LIMITED');
  });

  it('a deactivated seller with the right password (SELLER_INACTIVE) is not counted as a failure', async () => {
    const admin = await loginAs(h.app, 'admin');
    await call(h.app, 'PATCH', `/api/sellers/${world.sellerIds[0]}`, admin, { active: false });
    for (let i = 0; i < 6; i++) expect((await login('vendedor.a', PASSWORD, '10.0.0.16')).json().error.code).toBe('SELLER_INACTIVE');
  });
});

describe('ticket-code rate limit (Q19): 10 unknown codes per minute per session', () => {
  async function soldCode(): Promise<string> {
    const seller = await loginAs(h.app, 'vendedor.a');
    const sold = await call(h.app, 'POST', '/api/tickets', seller, saleOf(world.liveDrawId, [{ betType: 'SINGLE', numbers: [1], stake: '100' }]));
    return sold.json().ticket.code as string;
  }

  it('50 lookups of a code that exists are all allowed, and payments of it too', async () => {
    const code = await soldCode();
    const cashier = await loginAs(h.app, 'vendedor.b');
    for (let i = 0; i < 50; i++) expect((await call(h.app, 'GET', `/api/tickets/${code}`, cashier)).statusCode).toBe(200);
    for (let i = 0; i < 15; i++) expect((await call(h.app, 'POST', `/api/tickets/${code}/pay`, cashier)).json().error.code).toBe('RESULTS_NOT_ENTERED');
  });

  it('10 unknown codes are answered TICKET_NOT_FOUND; the 11th is RATE_LIMITED, with retryAfterSeconds', async () => {
    const cashier = await loginAs(h.app, 'vendedor.b');
    for (let i = 0; i < 10; i++) expect((await call(h.app, 'GET', `/api/tickets/ZZZZZZZZ${String(i).padStart(2, '0')}`, cashier)).json().error.code).toBe('TICKET_NOT_FOUND');
    const blocked = await call(h.app, 'GET', '/api/tickets/ZZZZZZZZ99', cashier);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe('RATE_LIMITED');
    expect(blocked.json().error.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.json().error.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it('lookup and pay share the miss count; real lookups in between do not reset or use it', async () => {
    const code = await soldCode();
    const cashier = await loginAs(h.app, 'vendedor.b');
    for (let i = 0; i < 5; i++) {
      expect((await call(h.app, 'GET', `/api/tickets/YYYYYYYY0${i}`, cashier)).json().error.code).toBe('TICKET_NOT_FOUND');
      expect((await call(h.app, 'GET', `/api/tickets/${code}`, cashier)).statusCode).toBe(200);
      expect((await call(h.app, 'POST', `/api/tickets/YYYYYYYY1${i}/pay`, cashier)).json().error.code).toBe('TICKET_NOT_FOUND');
    }
    expect((await call(h.app, 'POST', '/api/tickets/YYYYYYYY99/pay', cashier)).json().error.code).toBe('RATE_LIMITED');
  });

  it('once blocked, a real code is refused too (no answer reveals which codes exist); other sessions are unaffected', async () => {
    const code = await soldCode();
    const guesser = await loginAs(h.app, 'vendedor.b');
    for (let i = 0; i < 10; i++) await call(h.app, 'GET', `/api/tickets/XXXXXXXX${String(i).padStart(2, '0')}`, guesser);
    expect((await call(h.app, 'GET', `/api/tickets/${code}`, guesser)).json().error.code).toBe('RATE_LIMITED');
    expect((await call(h.app, 'GET', '/api/tickets/XXXXXXXX99', guesser)).json().error.code).toBe('RATE_LIMITED');

    const other = await loginAs(h.app, 'vendedor.b');
    expect((await call(h.app, 'GET', `/api/tickets/${code}`, other)).statusCode).toBe(200);
    // Other routes are not limited.
    expect((await call(h.app, 'GET', '/api/me', guesser)).statusCode).toBe(200);
  });
});

describe('password policy (Q17)', () => {
  it('a new seller needs a password of at least 8 characters', async () => {
    const admin = await loginAs(h.app, 'admin');
    const seller = (password: string, username: string) => call(h.app, 'POST', '/api/sellers', admin, { username, displayName: 'Nuevo', password, branchId: world.branchId });
    const short = await seller('1234567', 'nuevo.a');
    expect(short.statusCode).toBe(400);
    expect(short.json()).toEqual({ error: { code: 'INVALID_REQUEST', issues: ['password'] } });
    expect((await seller('12345678', 'nuevo.b')).statusCode).toBe(201);
  });
});
