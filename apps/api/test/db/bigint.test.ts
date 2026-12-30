/**
 * Item 4 (bigint handling): every int8 column, and every aggregate over money, comes back from the
 * database as a JS BigInt: never a Number, never a string.
 */
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { parseIntegerNumeric, parseInt8 } from '../../src/db/types';
import { createFixtures, inRollback, insertTicket, testDb } from './support';

const db = testDb();
afterAll(() => db.destroy());

describe('pg type parsers', () => {
  it('parse int8 and integer numeric to BigInt beyond 2^53', () => {
    expect(parseInt8('9007199254740993')).toBe(9007199254740993n);
    expect(parseIntegerNumeric('-12345678901234567890')).toBe(-12345678901234567890n);
  });

  it('reject a fractional numeric instead of rounding it', () => {
    expect(() => parseIntegerNumeric('1.5')).toThrow(/Non-integer/);
  });
});

describe('bigint columns come back as BigInt', () => {
  it('every bigint column in the schema', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      await trx.insertInto('limit_counter').values({ draw_id: f.drawId, key_id: 'SINGLE:001', bet_type: 'SINGLE', numbers: [1], limit_amount: 2000n, consumed: 500n }).execute();
      const ticketId = await insertTicket(trx, f);
      await trx
        .insertInto('ticket_line')
        .values([
          { ticket_id: ticketId, line_index: 1, bet_type: 'PAIR', numbers: [1, 2], limit_key_id: 'PAIR:001-002', stake: 100n, pair_first_second: 1000n, pair_first_third: 1000n, pair_second_third: 100n },
          { ticket_id: ticketId, line_index: 2, bet_type: 'TRIPLE', numbers: [1, 2, 3], limit_key_id: 'TRIPLE:001-002-003', stake: 100n, triple_all: 20000n, triple_two_of_three: 100n, triple_two_of_three_enabled: true },
        ])
        .execute();
      await trx.updateTable('ticket').where('id', '=', ticketId).set({ prize: 9_007_199_254_740_993n }).execute();
      await trx.updateTable('ticket_line').where('ticket_id', '=', ticketId).set({ prize: 0n }).execute();

      const columns = await sql<{ table_name: string; column_name: string }>`
        SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND data_type = 'bigint' AND table_name <> 'schema_migrations'
        ORDER BY table_name, column_name`.execute(trx);
      // draw 11, draw_total_counter 2, limit_counter 2, ticket 3 (with commission), ticket_line 10. A new money column must be added here.
      expect(columns.rows.length).toBe(28);

      for (const { table_name, column_name } of columns.rows) {
        const result = await sql<{ value: unknown }>`SELECT ${sql.ref(column_name)} AS value FROM ${sql.table(table_name)} WHERE ${sql.ref(column_name)} IS NOT NULL LIMIT 1`.execute(trx);
        expect(result.rows.length, `${table_name}.${column_name} has a value to check`).toBe(1);
        expect(typeof result.rows[0]!.value, `${table_name}.${column_name}`).toBe('bigint');
      }

      const big = await trx.selectFrom('ticket').select('prize').where('id', '=', ticketId).executeTakeFirstOrThrow();
      expect(big.prize).toBe(9_007_199_254_740_993n); // 2^53 + 1: would be rounded as a Number
    });
  });

  it('SUM over money and COUNT come back as BigInt', async () => {
    await inRollback(db, async (trx) => {
      const f = await createFixtures(trx);
      await insertTicket(trx, f, { stake: 500n });
      await insertTicket(trx, f, { stake: 700n });
      const row = await trx
        .selectFrom('ticket')
        .select((eb) => [eb.fn.sum<bigint>('total_stake').as('sales'), eb.fn.countAll<bigint>().as('tickets')])
        .where('draw_id', '=', f.drawId)
        .executeTakeFirstOrThrow();
      expect(row).toEqual({ sales: 1200n, tickets: 2n });
    });
  });
});
