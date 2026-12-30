import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

describe('loadConfig', () => {
  it('uses defaults that match docker-compose.yml', () => {
    expect(loadConfig({})).toEqual({
      databaseUrl: 'postgres://lottery:lottery@localhost:5433/lottery',
      host: '127.0.0.1',
      port: 3000,
      cookieSecure: false,
      trustProxy: false,
      businessName: 'Banca Demo',
      migrateOnStart: false,
      moneyUnit: 'PESOS',
    });
  });

  it('MONEY_UNIT: pesos by default, points when asked, anything else refused', () => {
    expect(loadConfig({ MONEY_UNIT: 'points' }).moneyUnit).toBe('POINTS');
    expect(() => loadConfig({ MONEY_UNIT: 'dollars' })).toThrow(/MONEY_UNIT/);
  });

  it('rejects an invalid port', () => {
    expect(() => loadConfig({ API_PORT: 'abc' })).toThrow(/API_PORT/);
    expect(() => loadConfig({ API_PORT: '70000' })).toThrow(/API_PORT/);
  });

  it('MIGRATE_ON_START: only "1" turns it on', () => {
    expect(loadConfig({ MIGRATE_ON_START: '1' }).migrateOnStart).toBe(true);
    expect(loadConfig({ MIGRATE_ON_START: '0' }).migrateOnStart).toBe(false);
    expect(loadConfig({ MIGRATE_ON_START: 'true' }).migrateOnStart).toBe(false);
  });

  it('BUSINESS_NAME: trimmed, 1 to 40 characters (it must fit an 80 mm ticket)', () => {
    expect(loadConfig({ BUSINESS_NAME: '  Banca La Suerte  ' }).businessName).toBe('Banca La Suerte');
    expect(() => loadConfig({ BUSINESS_NAME: ' ' })).toThrow(/BUSINESS_NAME/);
    expect(() => loadConfig({ BUSINESS_NAME: 'x'.repeat(41) })).toThrow(/BUSINESS_NAME/);
  });
});
