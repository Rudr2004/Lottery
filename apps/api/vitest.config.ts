import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'api',
    include: ['test/**/*.test.ts'],
    // Resets and migrates the test database (TEST_DATABASE_URL) once per run.
    globalSetup: ['test/global-setup.ts'],
    // Database tests share one PostgreSQL database: run test files one at a time.
    fileParallelism: false,
    // Every file starts from empty tables (a failed file never leaks rows into the next).
    setupFiles: ['test/setup-file.ts'],
    // Wide margins: the suite must pass on a loaded machine (argon2 logins, typecheck and lint
    // running alongside). Long concurrency tests set their own, larger timeout.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
