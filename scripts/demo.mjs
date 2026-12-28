// `pnpm demo:reset [MINUTES]`: resets the demo database between rehearsals and the presentation.
// Drops and re-creates the schema, creates the accounts (on the demo server each gets its own random
// password, printed once) and a draw on sale now with its cut-off in MINUTES (default 240).
// Runs only where DEMO_DATABASE=1 (set in the demo server's api container) or on a local database.
import { spawnSync } from 'node:child_process';

const minutes = process.argv[2] ?? '240';
if (!/^\d+$/.test(minutes) || Number(minutes) < 1) {
  console.error('Usage: pnpm demo:reset [MINUTES]  (cut-off of the open draw, in minutes from now)');
  process.exit(1);
}
const url = new URL(process.env.DATABASE_URL ?? 'postgres://lottery:lottery@localhost:5433/lottery');
const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
if (!local && process.env.DEMO_DATABASE !== '1') {
  console.error(`Refusing: ${url.hostname} is not marked as a demo database (DEMO_DATABASE=1).`);
  process.exit(1);
}
const result = spawnSync('pnpm', ['--silent', '--filter', '@lottery/api', 'db:reset', `--open-now=${minutes}`], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, ALLOW_DB_RESET: '1' },
});
process.exit(result.status ?? 1);
