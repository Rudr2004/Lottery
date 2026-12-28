// CI entry point: `pnpm verify`. Runs every check, reports a summary, exits non-zero if any failed.
// The database tests expect PostgreSQL to be running (`pnpm db:local:start` or `pnpm db:docker:up`).
//
// Each step's output is shown live and also kept; when a step fails, its full output is written to
// `.ci/last-<step>-failure.log` (the test step: `.ci/last-test-failure.log`) so an intermittent
// failure can be diagnosed after the fact.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const steps = [
  ['typecheck', 'pnpm typecheck'],
  ['lint', 'pnpm lint'],
  ['test', 'pnpm test'],
  ['i18n keys', 'pnpm i18n:check'],
];

const LOG_DIR = '.ci';

function run(command) {
  return new Promise((resolve) => {
    const child = spawn(command, { shell: true, stdio: ['inherit', 'pipe', 'pipe'], env: { ...process.env, ...(process.stdout.isTTY && process.env.FORCE_COLOR === undefined ? { FORCE_COLOR: '1' } : {}) } });
    const chunks = [];
    child.stdout.on('data', (d) => {
      chunks.push(d);
      process.stdout.write(d);
    });
    child.stderr.on('data', (d) => {
      chunks.push(d);
      process.stderr.write(d);
    });
    child.on('close', (code) => resolve({ status: code, output: Buffer.concat(chunks).toString('utf8') }));
  });
}

const results = [];
for (const [name, command] of steps) {
  console.log(`\n=== ${name}: ${command}`);
  const started = Date.now();
  const { status, output } = await run(command);
  const ok = status === 0;
  if (!ok) {
    mkdirSync(LOG_DIR, { recursive: true });
    const file = join(LOG_DIR, `last-${name.replace(/\W+/g, '-')}-failure.log`);
    // Colours are kept on screen and stripped from the saved log.
    // eslint-disable-next-line no-control-regex
    const plain = output.replace(/\x1b\[[0-9;]*m/g, '');
    writeFileSync(file, `# ${command}\n# exit ${status}, ${new Date().toISOString()}\n\n${plain}`);
    console.log(`\n(full output saved to ${file})`);
  }
  results.push({ name, ok, seconds: ((Date.now() - started) / 1000).toFixed(1) });
}

console.log('\n=== CI summary');
for (const { name, ok, seconds } of results) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(10)} ${seconds}s`);
}
process.exit(results.every((r) => r.ok) ? 0 : 1);
