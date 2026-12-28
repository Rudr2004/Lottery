import { sql, type Kysely } from 'kysely';
import type { Database } from './schema';

export interface DbClock {
  /** clock_timestamp() as PostgreSQL text, full microsecond precision: store this exact value. */
  readonly text: string;
  /** The same instant floored to epoch milliseconds: pass this to rules-core (see DECISIONS D12). */
  readonly ms: number;
}

/**
 * Reads the database's real current time. Inside a transaction, now() is the time the transaction
 * started; clock_timestamp() is the time of this call (RULES C-1).
 */
export async function readClock(db: Kysely<Database>): Promise<DbClock> {
  const { rows } = await sql<{ text: string; ms: bigint }>`
    SELECT t::text AS text, floor(extract(epoch FROM t) * 1000)::bigint AS ms
    FROM (SELECT clock_timestamp() AS t) AS clock`.execute(db);
  const row = rows[0]!;
  return { text: row.text, ms: Number(row.ms) };
}
