import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { testDb } from './db/support';

describe('GET /api/health', () => {
  const db = testDb();
  const app = buildApp({ db });
  afterAll(async () => {
    await app.close();
    await db.destroy();
  });

  it('returns ok and the business name without a session', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', business: { name: 'Banca Demo', unit: 'PESOS' } });
  });

  it('the business name comes from BUSINESS_NAME', async () => {
    const named = buildApp({ db, businessName: 'Banca La Suerte' });
    try {
      expect((await named.inject({ method: 'GET', url: '/api/health' })).json()).toEqual({ status: 'ok', business: { name: 'Banca La Suerte', unit: 'PESOS' } });
    } finally {
      await named.close();
    }
  });

  it('unknown routes return NOT_FOUND as a code', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: { code: 'NOT_FOUND' } });
  });
});
