/**
 * A CHECK constraint that evaluates to NULL ("unknown") passes. This test reads every CHECK in the
 * schema from the catalog and requires each one that references a nullable column to be written as
 * coalesce(<expr>, false), so it can never be unknown. (Constraints over NOT NULL columns only
 * cannot be unknown unless they call a function that returns NULL; those are listed separately.)
 */
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { testDb } from './support';

const db = testDb();
afterAll(() => db.destroy());

interface CheckRow {
  table_name: string;
  constraint_name: string;
  definition: string;
  nullable_columns: string[];
}

const NULL_SAFE = /^CHECK \(COALESCE\([\s\S]*, false\)\)$/;

describe('CHECK constraints are explicit about NULL', () => {
  it('every CHECK over a nullable column is coalesce(<expr>, false)', async () => {
    const { rows } = await sql<CheckRow>`
      SELECT c.conrelid::regclass::text AS table_name,
             c.conname AS constraint_name,
             pg_get_constraintdef(c.oid) AS definition,
             coalesce(array_agg(a.attname::text ORDER BY a.attname) FILTER (WHERE NOT a.attnotnull), '{}') AS nullable_columns
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
      WHERE c.contype = 'c' AND c.connamespace = 'public'::regnamespace
      GROUP BY c.oid, c.conrelid, c.conname
      ORDER BY 1, 2`.execute(db);

    const withNullable = rows.filter((r) => r.nullable_columns.length > 0);
    // Sanity: the catalog query sees the constraints this test is about.
    expect(withNullable.map((r) => r.constraint_name)).toEqual(
      expect.arrayContaining(['ticket_paid_only_winners', 'ticket_prize_non_negative', 'draw_results_non_negative', 'app_user_seller_has_branch']),
    );

    const unsafe = withNullable.filter((r) => !NULL_SAFE.test(r.definition)).map((r) => `${r.table_name}.${r.constraint_name}: ${r.definition}`);
    expect(unsafe).toEqual([]);
  });

  it('functions used in CHECKs over NOT NULL columns never return NULL for valid input types', async () => {
    // bet_numbers_valid is STRICT (NULL in → NULL out), but its arguments are NOT NULL columns.
    const { rows } = await sql<{ columns_not_null: boolean }>`
      SELECT bool_and(a.attnotnull) AS columns_not_null
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
      WHERE c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%bet_numbers_valid%'`.execute(db);
    expect(rows[0]!.columns_not_null).toBe(true);
    // And for an array containing NULL, it returns false (not NULL).
    const r = await sql<{ v: boolean | null }>`SELECT bet_numbers_valid('PAIR', ARRAY[1, NULL]::smallint[]) AS v`.execute(db);
    expect(r.rows[0]!.v).toBe(false);
  });
});
