import { createPool, databaseName } from '../src/db/connection';
import { migrate, resetSchema } from '../src/db/migrate';
import { TEST_DATABASE_URL } from './db/support';

export default async function setup(): Promise<void> {
  const name = databaseName(TEST_DATABASE_URL);
  if (!name.endsWith('_test')) {
    throw new Error(`Refusing to reset "${name}": the test database name must end with _test (TEST_DATABASE_URL).`);
  }
  const pool = createPool(TEST_DATABASE_URL, { max: 1 });
  try {
    await resetSchema(pool);
    await migrate(pool);
  } catch (error) {
    throw new Error(`Test database setup failed for ${name}. Is PostgreSQL running (pnpm db:local:start)?`, { cause: error });
  } finally {
    await pool.end();
  }
}
