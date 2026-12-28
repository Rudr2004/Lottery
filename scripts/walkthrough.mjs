// `pnpm walkthrough`: the manual-test workflow (docs/MANUAL_TEST.md, part B) driven through the
// screens like a person would: clicks and typing only, a screenshot after every step, and
// docs/walkthrough/log.txt with console errors, failed requests and horizontal overflow.
// Uses its own servers and the lottery_e2e database, like `pnpm e2e`; do not run both at once.
import { rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const dir = path.resolve('docs', 'walkthrough');
rmSync(dir, { recursive: true, force: true });
const result = spawnSync('pnpm', ['exec', 'playwright', 'test', '-c', 'e2e/screenshots.config.ts', 'walkthrough'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, WALKTHROUGH_DIR: dir },
});
if (result.status === 0) console.log(`Walkthrough written to ${path.relative(process.cwd(), dir)}`);
process.exit(result.status ?? 1);
