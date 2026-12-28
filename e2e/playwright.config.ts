import { defineConfig } from '@playwright/test';

/**
 * Journeys J1–J7 in a real browser against a real API and PostgreSQL.
 *
 * They use their own database (E2E_DATABASE_URL, default lottery_e2e on the local server) and their
 * own ports (API 3100, web 5174), so they never touch the dev database or a running dev server.
 * The database is reset and seeded every run, before the API starts.
 * The installed Google Chrome is used (no browser download); set E2E_BROWSER_CHANNEL=msedge for Edge.
 */
const databaseUrl = process.env.E2E_DATABASE_URL ?? 'postgres://lottery:lottery@localhost:5433/lottery_e2e';
/** Remote smoke run against a deployed demo (see e2e/support.ts): no local servers are started. */
const remoteUrl = process.env.E2E_BASE_URL;
const apiPort = 3100;
const webPort = 5174;

export default defineConfig({
  testDir: '.',
  testIgnore: ['screens/**'], // `pnpm screenshots`, not part of the journeys
  outputDir: '../.ci/e2e-results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { outputFolder: '../.ci/e2e-report', open: 'never' }]],
  use: {
    baseURL: remoteUrl ?? `http://127.0.0.1:${webPort}`,
    channel: process.env.E2E_BROWSER_CHANNEL ?? 'chrome',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: remoteUrl
    ? []
    : [
        {
          command: 'pnpm --filter @lottery/api db:reset && pnpm --filter @lottery/api start',
          url: `http://127.0.0.1:${apiPort}/api/me`, // 401 when up: Playwright counts 401 as ready
          env: { DATABASE_URL: databaseUrl, API_PORT: String(apiPort), SEED_PASSWORD: 'demo1234' },
          reuseExistingServer: false,
          timeout: 120_000,
        },
        {
          command: `pnpm --filter @lottery/web exec vite --port ${webPort} --strictPort --host 127.0.0.1 --bypass-lock`,
          url: `http://127.0.0.1:${webPort}`,
          env: { API_PROXY_TARGET: `http://127.0.0.1:${apiPort}` },
          reuseExistingServer: false,
          timeout: 120_000,
        },
      ],
});
