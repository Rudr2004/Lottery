/**
 * The permission matrix (features brief): every endpoint × anonymous / admin / seller / manager. The API
 * enforces each one. Anonymous → 401 UNAUTHENTICATED; wrong role → 403 FORBIDDEN; right role →
 * anything but 401/403 (the request itself may still be invalid, which is fine here).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, loginAll, loginAs, PASSWORD, resetWorld, type Sessions, type World } from './harness';

const h = createHarness();
// Every route the app registers (collected before the app loads its plugins).
const registered: string[] = [];
h.app.addHook('onRoute', (route) => {
  for (const method of [route.method].flat()) if (method !== 'HEAD') registered.push(`${method} ${route.url}`);
});
let world: World;
let s: Sessions;
let manager: string;
beforeAll(async () => {
  world = await resetWorld(h.db);
  s = await loginAll(h.app);
  await call(h.app, 'POST', '/api/managers', s.admin, { displayName: 'Gerente', username: 'gerente', password: PASSWORD });
  manager = await loginAs(h.app, 'gerente');
});
afterAll(() => h.close());

type Role = 'admin' | 'seller' | 'manager';
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
const D = () => world.liveDrawId;

const MATRIX: [Method, () => string, Role[]][] = [
  ['GET', () => '/api/me', ['admin', 'seller', 'manager']],
  ['PUT', () => '/api/me/language', ['admin', 'seller', 'manager']],
  ['GET', () => '/api/lotteries', ['admin']],
  ['POST', () => '/api/lotteries', ['admin']],
  ['GET', () => '/api/branches', ['admin']],
  ['POST', () => '/api/branches', ['admin']],
  ['GET', () => '/api/sellers', ['admin']],
  ['GET', () => '/api/managers', ['admin']],
  ['POST', () => '/api/managers', ['admin']],
  ['PATCH', () => `/api/managers/${world.sellerIds[0]}`, ['admin']],
  ['GET', () => '/api/team', ['manager']],
  ['POST', () => '/api/sellers', ['admin']],
  ['PATCH', () => `/api/sellers/${world.sellerIds[1]}`, ['admin']],
  ['GET', () => '/api/draws', ['admin']],
  ['POST', () => '/api/draws', ['admin']],
  ['GET', () => `/api/draws/${D()}`, ['admin']],
  ['PUT', () => `/api/draws/${D()}`, ['admin']],
  ['PUT', () => `/api/draws/${D()}/schedule`, ['admin']],
  // The live draw is OPEN, so the admin's call is refused (409) and nothing is deleted.
  ['DELETE', () => `/api/draws/${D()}`, ['admin']],
  ['POST', () => `/api/draws/${world.drawId}/open`, ['admin']],
  ['POST', () => `/api/draws/${world.drawId}/close`, ['admin']],
  ['GET', () => `/api/draws/${D()}/limits`, ['admin']],
  ['PUT', () => `/api/draws/${D()}/limits/keys`, ['admin']],
  ['PUT', () => `/api/draws/${D()}/limits/defaults/SINGLE`, ['admin']],
  ['PUT', () => `/api/draws/${D()}/limits/total`, ['admin']],
  ['POST', () => `/api/draws/${D()}/results/preview`, ['admin']],
  ['PUT', () => `/api/draws/${D()}/results`, ['admin']],
  ['GET', () => `/api/draws/${D()}/results/summary`, ['admin']],
  ['GET', () => `/api/draws/${D()}/winners`, ['admin']],
  ['GET', () => `/api/draws/${D()}/numbers`, ['admin']],
  ['GET', () => `/api/draws/${D()}/watch`, ['admin']],
  ['GET', () => `/api/draws/${D()}/report`, ['admin']],
  ['GET', () => '/api/sell/draws', ['seller']],
  ['POST', () => '/api/tickets', ['seller']],
  ['GET', () => '/api/my/draws', ['seller']],
  ['GET', () => `/api/my/tickets?drawId=${D()}`, ['seller']],
  ['GET', () => '/api/tickets/0000000000', ['admin', 'seller', 'manager']],
  // Role level; per ticket, the rules decide (own ticket / team / any): business.test.ts.
  ['POST', () => '/api/tickets/0000000000/cancel', ['admin', 'seller', 'manager']],
  ['POST', () => '/api/tickets/0000000000/pay', ['admin', 'seller']],
  // Role level; per ticket, only its own seller or an admin may print (print.test.ts).
  ['POST', () => '/api/tickets/0000000000/print', ['admin', 'seller']],
  ['GET', () => '/api/tickets/0000000000/prints', ['admin']],
];

describe('permission matrix', () => {
  it.each(MATRIX.map(([method, url, roles]) => [method, url, roles] as const))('%s %s', async (method, url, roles) => {
    const anonymous = await call(h.app, method, url(), undefined, method === 'GET' ? undefined : {});
    expect(anonymous.statusCode, 'anonymous').toBe(401);
    expect(anonymous.json().error.code).toBe('UNAUTHENTICATED');

    for (const role of ['admin', 'seller', 'manager'] as const) {
      const cookie = role === 'admin' ? s.admin : role === 'seller' ? s.sellerA : manager;
      const response = await call(h.app, method, url(), cookie, method === 'GET' ? undefined : {});
      if (roles.includes(role)) {
        expect([401, 403], `${role} should be allowed`).not.toContain(response.statusCode);
      } else {
        expect(response.statusCode, `${role} should be forbidden`).toBe(403);
        expect(response.json().error.code).toBe('FORBIDDEN');
      }
    }
  });

  it('covers every registered route except the public ones (login, logout, health)', () => {
    const PUBLIC = ['POST /api/auth/login', 'POST /api/auth/logout', 'GET /api/health'];
    const normalise = (method: string, url: string) =>
      `${method} ${url
        .replace(/\?.*$/, '')
        .replace(/\/0000000000/, '/:code')
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ':id')
        .replace(/\/SINGLE$/, '/:betType')}`;
    const inMatrix = MATRIX.map(([method, url]) => normalise(method, url())).sort();
    const protectedRoutes = registered.filter((r) => !PUBLIC.includes(r)).sort();
    expect(inMatrix).toEqual(protectedRoutes);
  });
});
