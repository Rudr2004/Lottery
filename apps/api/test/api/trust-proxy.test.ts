import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, createHarness, resetWorld } from './harness';

// Behind nginx every request arrives from the proxy's address. TRUST_PROXY=1 makes the rate limits
// key on the client address from X-Forwarded-For; without it the header is ignored (anyone could
// send it), so it must only be turned on behind a proxy that sets it.
const behindProxy = createHarness({ trustProxy: true });
const direct = createHarness();
afterAll(async () => {
  await behindProxy.close();
  await direct.close();
});
beforeAll(() => resetWorld(behindProxy.db).then(() => undefined));

const fail = (app: typeof direct.app, forwardedFor: string) =>
  app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'vendedor.a', password: 'wrong-password' }, remoteAddress: '10.9.9.9', headers: { 'x-forwarded-for': forwardedFor } });
const succeed = (app: typeof direct.app, forwardedFor: string) =>
  app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'vendedor.a', password: PASSWORD }, remoteAddress: '10.9.9.9', headers: { 'x-forwarded-for': forwardedFor } });

describe('TRUST_PROXY and the login rate limit', () => {
  it('on: one client failing 5 times does not lock the seller out for other clients behind the same proxy', async () => {
    for (let i = 0; i < 5; i++) await fail(behindProxy.app, '203.0.113.7');
    expect((await succeed(behindProxy.app, '203.0.113.7')).json().error.code).toBe('AUTH_RATE_LIMITED');
    expect((await succeed(behindProxy.app, '198.51.100.20')).statusCode).toBe(200);
  });

  it('off (default): X-Forwarded-For is ignored, so a forged header cannot dodge the limit', async () => {
    for (let i = 0; i < 5; i++) await fail(direct.app, `203.0.113.${i}`);
    expect((await succeed(direct.app, '198.51.100.99')).json().error.code).toBe('AUTH_RATE_LIMITED');
  });
});
