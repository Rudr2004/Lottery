// Regenerates the 80 mm PDF samples in docs/print-samples (es/en, original/copy) from Chrome,
// by running the print journeys with PRINT_SAMPLES_DIR set. Uses the e2e database (reset first).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const result = spawnSync('pnpm', ['exec', 'playwright', 'test', '-c', 'e2e/playwright.config.ts', 'print.spec'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, PRINT_SAMPLES_DIR: path.join(root, 'docs', 'print-samples') },
});
process.exit(result.status ?? 1);
