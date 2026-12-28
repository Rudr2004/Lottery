import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createPool } from '../../src/db/connection';
import { MIGRATIONS_DIR, migrate, readMigrations } from '../../src/db/migrate';
import { TEST_DATABASE_URL } from './support';

describe('migrations', () => {
  const pool = createPool(TEST_DATABASE_URL, { max: 2 });
  afterAll(() => pool.end());

  it('are all applied by the global setup, and re-running applies nothing', async () => {
    const files = await readMigrations();
    const { rows } = await pool.query<{ name: string }>('SELECT name FROM schema_migrations ORDER BY name');
    expect(rows.map((r) => r.name)).toEqual(files.map((f) => f.name));
    expect(await migrate(pool)).toEqual([]);
  });

  it('refuse to run when an applied migration has been edited', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lottery-migrations-'));
    const original = await readFile(join(MIGRATIONS_DIR, '0001_schema.sql'), 'utf8');
    await writeFile(join(dir, '0001_schema.sql'), `${original}\n-- edited\n`);
    await expect(migrate(pool, dir)).rejects.toThrow(/0001_schema\.sql has been edited/);
  });

  it('refuse to run when an applied migration is missing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lottery-migrations-'));
    await expect(migrate(pool, dir)).rejects.toThrow(/0001_schema\.sql is missing/);
  });
});
