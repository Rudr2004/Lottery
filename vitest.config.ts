import { defineConfig } from 'vitest/config';

// Each workspace package has its own vitest.config.ts; `pnpm test` runs them all.
export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/*', 'tools'],
  },
});
