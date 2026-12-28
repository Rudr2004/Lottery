// Database commands: `pnpm db:migrate`, `pnpm db:seed [YYYY-MM-DD]`, `pnpm db:reset [YYYY-MM-DD]`,
// `pnpm db:check` (re-reads every table and verifies invariants 1–7; exit 1 on any violation).
// Uses DATABASE_URL (default: the local dev database).
import { randomBytes } from 'node:crypto';
import { DEFAULT_SETTINGS } from '@lottery/rules-core';
import { loadConfig } from '../src/config';
import { createDb, createPool, databaseName } from '../src/db/connection';
import { checkInvariants } from '../src/services/invariants';
import { migrate, resetSchema } from '../src/db/migrate';
import { SEED_DATA, seed } from '../src/db/seed';

const [command, arg] = process.argv.slice(2);
// `seed`/`reset` take a date (YYYY-MM-DD) or `--open-now[=MINUTES]` (default 240): a demo draw
// that is on sale right away. Allowed on a local database, or on a demo database (DEMO_DATABASE=1).
const openNow = arg?.match(/^--open-now(?:=(\d+))?$/);
const date = openNow ? undefined : arg;
const { databaseUrl } = loadConfig(process.env);
const MIN_PASSWORD_LENGTH = 8;

function isLocal(url: string): boolean {
  const { hostname } = new URL(url);
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

/**
 * Seed passwords. A local database (development, tests) uses one shared password: SEED_PASSWORD,
 * default `demo1234`. Any other database (the demo server) always gets a unique random password per
 * account, printed once; `demo1234` is never used there.
 */
function seedPasswords(url: string): { password: (username: string) => string; generated: Map<string, string> | null } {
  if (isLocal(url)) {
    const shared = process.env.SEED_PASSWORD ?? 'demo1234';
    if (shared.length < MIN_PASSWORD_LENGTH) throw new Error(`SEED_PASSWORD must have at least ${MIN_PASSWORD_LENGTH} characters.`);
    return { password: () => shared, generated: null };
  }
  const generated = new Map<string, string>();
  return {
    password: (username) => {
      const password = randomBytes(12).toString('base64url'); // 16 characters, 96 bits
      generated.set(username, password);
      return password;
    },
    generated,
  };
}

function assertSafeToReset(url: string): void {
  const { hostname } = new URL(url);
  if (!isLocal(url) && process.env.ALLOW_DB_RESET !== '1') {
    throw new Error(`Refusing to reset non-local database ${databaseName(url)} on ${hostname}. Set ALLOW_DB_RESET=1 to override.`);
  }
}

async function main(): Promise<void> {
  const pool = createPool(databaseUrl);
  const db = createDb(pool);
  try {
    switch (command ?? '') {
      case 'migrate': {
        const ran = await migrate(pool);
        console.log(ran.length ? `Applied: ${ran.join(', ')}` : 'Database is up to date.');
        break;
      }
      case 'reset':
      case 'seed': {
        if (command === 'reset') {
          assertSafeToReset(databaseUrl);
          await resetSchema(pool);
          console.log(`Reset ${databaseName(databaseUrl)}; applied: ${(await migrate(pool)).join(', ')}`);
        }
        if (openNow && !isLocal(databaseUrl) && process.env.DEMO_DATABASE !== '1') {
          throw new Error('--open-now is for local and demo databases only. On the demo server set DEMO_DATABASE=1.');
        }
        const { password, generated } = seedPasswords(databaseUrl);
        const schedule = openNow ? { openNowForMinutes: Number(openNow[1] ?? '240') } : date ? { date } : {};
        const result = await db.transaction().execute((trx) => seed(trx, { password, ...schedule }));
        const users = [SEED_DATA.admin.username, ...SEED_DATA.sellers.map((s) => s.username)];
        console.log(`Seeded draw ${result.drawId}.`);
        if (generated) {
          console.log('Passwords (shown once; store them now):');
          for (const user of users) console.log(`  ${user.padEnd(12)} ${generated.get(user) ?? ''}`);
        } else {
          console.log(`Users: ${users.join(', ')} (local database: password from SEED_PASSWORD, default demo1234).`);
        }
        break;
      }
      case 'check': {
        const report = await checkInvariants(db, DEFAULT_SETTINGS);
        const { draws, tickets, lines, counters } = report.counts;
        console.log(`Checked ${databaseName(databaseUrl)}: ${draws} draws, ${tickets} tickets, ${lines} lines, ${counters} limit counters.`);
        for (const v of report.violations) console.log(`  invariant ${v.invariant}: ${v.message}`);
        console.log(report.ok ? 'Invariants 1-7: OK' : `Invariants 1-7: ${report.violations.length} violation(s)`);
        if (!report.ok) process.exitCode = 1;
        break;
      }
      default:
        throw new Error('Usage: db.ts migrate | seed [YYYY-MM-DD | --open-now[=MINUTES]] | reset [YYYY-MM-DD | --open-now[=MINUTES]] | check');
    }
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
