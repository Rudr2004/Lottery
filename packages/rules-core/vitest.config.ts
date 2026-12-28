import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'rules-core',
    include: ['test/**/*.test.ts'],
    // CPU-bound tests (1,000,000-triple exhaustive checks, properties): wide margins under load.
    testTimeout: 60_000,
  },
});
