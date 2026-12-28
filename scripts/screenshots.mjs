// `pnpm screenshots [before|after]` (default after): every screen as admin and as seller, in
// Spanish, at 1366×768 and 768×1024, into docs/screenshots/<set>/ (see e2e/screens/screens.spec.ts).
// Uses its own servers and the lottery_e2e database, like `pnpm e2e`; do not run both at once.
import { rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const set = process.argv[2] ?? 'after';
if (!/^[a-z0-9-]+$/.test(set)) {
  console.error('Usage: pnpm screenshots [before|after]');
  process.exit(1);
}
const dir = path.resolve('docs', 'screenshots', set);
rmSync(dir, { recursive: true, force: true });
const result = spawnSync('pnpm', ['exec', 'playwright', 'test', '-c', 'e2e/screenshots.config.ts'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, SCREENSHOTS_DIR: dir },
});
if (result.status === 0) console.log(`Screenshots written to ${path.relative(process.cwd(), dir)}`);
process.exit(result.status ?? 1);
