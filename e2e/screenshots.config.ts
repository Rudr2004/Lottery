import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/** `pnpm screenshots [before|after]` (scripts/screenshots.mjs): same servers and database as `pnpm e2e`. */
export default defineConfig({
  ...base,
  testDir: './screens',
  testIgnore: [],
  reporter: [['list']],
  use: { ...base.use, screenshot: 'off', trace: 'off' },
});
