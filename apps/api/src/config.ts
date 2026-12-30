export interface Config {
  readonly databaseUrl: string;
  readonly host: string;
  readonly port: number;
  /** COOKIE_SECURE=1 sends the session cookie only over HTTPS (demo server behind TLS). */
  readonly cookieSecure: boolean;
  /** TRUST_PROXY=1 when the API runs behind a reverse proxy (rate limits use the client IP). */
  readonly trustProxy: boolean;
  /** BUSINESS_NAME [SETTING]: the business name printed at the top of every ticket. */
  readonly businessName: string;
  /** MIGRATE_ON_START=1 (production): apply pending migrations before listening. Never seeds. */
  readonly migrateOnStart: boolean;
  /** MONEY_UNIT [SETTING]: PESOS (default, "RD$1,300") or POINTS ("1,300 pts"): how amounts are shown and printed. */
  readonly moneyUnit: MoneyUnit;
}

export type MoneyUnit = 'PESOS' | 'POINTS';

/** Sample name for the POC; the operator's real name is set with BUSINESS_NAME. */
export const DEFAULT_BUSINESS_NAME = 'Banca Demo';

const DEFAULT_DATABASE_URL = 'postgres://lottery:lottery@localhost:5433/lottery';

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const port = Number(env.API_PORT ?? '3000');
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid API_PORT: ${env.API_PORT ?? ''}`);
  }
  return {
    databaseUrl: env.DATABASE_URL ?? DEFAULT_DATABASE_URL,
    host: env.API_HOST ?? '127.0.0.1',
    port,
    cookieSecure: env.COOKIE_SECURE === '1',
    trustProxy: env.TRUST_PROXY === '1',
    businessName: businessName(env.BUSINESS_NAME),
    migrateOnStart: env.MIGRATE_ON_START === '1',
    moneyUnit: moneyUnit(env.MONEY_UNIT),
  };
}

function moneyUnit(value: string | undefined): MoneyUnit {
  const unit = (value ?? 'PESOS').trim().toUpperCase();
  if (unit !== 'PESOS' && unit !== 'POINTS') throw new Error('MONEY_UNIT must be PESOS or POINTS');
  return unit;
}

/** At most 40 characters so it fits two lines of an 80 mm ticket. */
function businessName(value: string | undefined): string {
  const name = (value ?? DEFAULT_BUSINESS_NAME).trim();
  if (name.length === 0 || name.length > 40) throw new Error('BUSINESS_NAME must be 1 to 40 characters');
  return name;
}
