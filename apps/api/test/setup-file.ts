import { sql } from 'kysely';
import { beforeAll } from 'vitest';
import { testDb } from './db/support';

/**
 * Runs before every test file: start from empty tables. Each file also cleans up after itself, but
 * if one file fails half-way (or a timed-out hook finishes late), the next file must not inherit
 * its rows. Files run one at a time (fileParallelism: false), so this never races another file.
 */
beforeAll(async () => {
  const db = testDb(1);
  try {
    await sql`TRUNCATE session, ticket_print, ticket_line, ticket, limit_counter, draw_total_counter, draw, app_user, branch, lottery CASCADE`.execute(db);
  } finally {
    await db.destroy();
  }
});
