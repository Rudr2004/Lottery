import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { checkInvariants } from '../../src/services/invariants';
import { DEFAULT_SETTINGS } from '@lottery/rules-core';
import { call, createHarness, dbNow, expectBetween, loginAll, resetWorld, saleOf, type Sessions, type World } from './harness';

const h = createHarness({ poolSize: 12 });
afterAll(() => h.close());
let world: World;
let s: Sessions;
beforeEach(async () => {
  world = await resetWorld(h.db);
  s = await loginAll(h.app);
});

async function sell(cookie: string): Promise<string> {
  const response = await call(h.app, 'POST', '/api/tickets', cookie, saleOf(world.liveDrawId, [{ betType: 'SINGLE', numbers: [7], stake: '500' }]));
  expect(response.statusCode, response.body).toBe(201);
  return response.json().ticket.code as string;
}
const print = (cookie: string, code: string) => call(h.app, 'POST', `/api/tickets/${code}/print`, cookie);
const prints = (cookie: string, code: string) => call(h.app, 'GET', `/api/tickets/${code}/prints`, cookie);

describe('ticket printing (Phase 6)', () => {
  it('the first print is the original, every later one a copy, with who and when; the business name comes with it', async () => {
    const code = await sell(s.sellerA);
    expect((await call(h.app, 'GET', `/api/tickets/${code}`, s.sellerA)).json().ticket.printed).toBe(false);

    const before = await dbNow(h.db);
    const first = await print(s.sellerA, code);
    expect(first.statusCode, first.body).toBe(200);
    const body = first.json();
    expect(body.print).toMatchObject({ isCopy: false, printedBy: { displayName: 'Vendedor A' } });
    expectBetween(body.print.printedAt, before, await dbNow(h.db));
    expect(body.business).toEqual({ name: 'Banca Demo' });
    expect(body.ticket).toMatchObject({ code, language: 'es', printed: true, totalStake: '500' });

    const reprint = (await print(s.sellerA, code)).json();
    expect(reprint.print).toMatchObject({ isCopy: true, printedBy: { displayName: 'Vendedor A' } });
    const byAdmin = (await print(s.admin, code)).json();
    expect(byAdmin.print).toMatchObject({ isCopy: true, printedBy: { displayName: 'Administrador' } });

    const history = await prints(s.admin, code);
    expect(history.statusCode).toBe(200);
    expect(history.json().prints.map((p: { isCopy: boolean; printedBy: { displayName: string } }) => [p.isCopy, p.printedBy.displayName])).toEqual([
      [false, 'Vendedor A'],
      [true, 'Vendedor A'],
      [true, 'Administrador'],
    ]);
  });

  it('only the selling seller or an admin may print; another seller is refused and nothing is recorded', async () => {
    const code = await sell(s.sellerA);
    const other = await print(s.sellerB, code);
    expect(other.statusCode).toBe(403);
    expect(other.json()).toEqual({ error: { code: 'FORBIDDEN' } });
    // The admin may print first: then that is the original.
    expect((await print(s.admin, code)).json().print.isCopy).toBe(false);
    expect((await prints(s.admin, code)).json().prints).toHaveLength(1);
    // Sellers cannot read the print history.
    expect((await prints(s.sellerA, code)).statusCode).toBe(403);
  });

  it('unknown codes are TICKET_NOT_FOUND (and count toward the unknown-code limit); scanned forms of a code work', async () => {
    expect((await print(s.sellerA, 'ZZZZZZZZZZ')).json()).toEqual({ error: { code: 'TICKET_NOT_FOUND' } });
    const code = await sell(s.sellerA);
    const scanned = `${code.slice(0, 5).toLowerCase()}-${code.slice(5)}`;
    expect((await print(s.sellerA, scanned)).json().print.isCopy).toBe(false);
  });

  it('ten simultaneous prints of a new ticket: exactly one original', async () => {
    const code = await sell(s.sellerA);
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => print(i % 2 ? s.admin : s.sellerA, code)));
    expect(results.map((r) => r.statusCode)).toEqual(Array(10).fill(200));
    expect(results.filter((r) => r.json().print.isCopy === false)).toHaveLength(1);
    expect((await prints(s.admin, code)).json().prints).toHaveLength(10);
    expect((await checkInvariants(h.db, DEFAULT_SETTINGS)).violations).toEqual([]);
  });

  it('prints use the seller\'s language at the sale, even after the seller switches language', async () => {
    expect((await call(h.app, 'PUT', '/api/me/language', s.sellerB, { language: 'en' })).statusCode).toBe(200);
    const english = await sell(s.sellerB);
    expect((await call(h.app, 'PUT', '/api/me/language', s.sellerB, { language: 'es' })).statusCode).toBe(200);
    expect((await print(s.sellerB, english)).json().ticket.language).toBe('en');
    expect((await print(s.admin, english)).json().ticket.language).toBe('en');
    const spanish = await sell(s.sellerA);
    expect((await print(s.admin, spanish)).json().ticket.language).toBe('es');
  });
});
