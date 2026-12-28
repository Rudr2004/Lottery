import { verify } from '@node-rs/argon2';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { SEED_DATA, seed } from '../../src/db/seed';
import { inRollback, testDb } from './support';

const db = testDb();
afterAll(() => db.destroy());

describe('seed data (brief, Phase 2)', () => {
  it('creates the lottery, an OPEN draw 08:00 / 12:50 / 13:00 Santo Domingo time, payouts, limits and users', async () => {
    await inRollback(db, async (trx) => {
      const result = await seed(trx, { password: 'secret-pw', date: '2026-12-29' });

      const draw = await trx.selectFrom('draw').selectAll().where('id', '=', result.drawId).executeTakeFirstOrThrow();
      // UTC−4: 08:00 local = 12:00 UTC, 12:50 = 16:50, 13:00 = 17:00.
      expect(draw.open_at.toISOString()).toBe('2026-12-29T12:00:00.000Z');
      expect(draw.cutoff_at.toISOString()).toBe('2026-12-29T16:50:00.000Z');
      expect(draw.draw_at.toISOString()).toBe('2026-12-29T17:00:00.000Z');
      expect(draw.status).toBe('OPEN');
      expect(draw.opened_at).toBeInstanceOf(Date);
      expect([draw.single_first, draw.single_second, draw.single_third]).toEqual([60n, 8n, 4n]);
      expect([draw.pair_first_second, draw.pair_first_third, draw.pair_second_third]).toEqual([1000n, 1000n, 100n]);
      expect([draw.triple_all, draw.triple_two_of_three, draw.triple_two_of_three_enabled]).toEqual([20000n, 100n, true]);
      expect([draw.default_limit_single, draw.default_limit_pair, draw.default_limit_triple]).toEqual([2000n, 2000n, 2000n]);

      const total = await trx.selectFrom('draw_total_counter').selectAll().where('draw_id', '=', result.drawId).executeTakeFirstOrThrow();
      expect(total).toEqual({ draw_id: result.drawId, limit_amount: 5_000_000n, consumed: 0n });

      const users = await trx.selectFrom('app_user').selectAll().orderBy('username').execute();
      expect(users.map((u) => [u.username, u.role, u.branch_id, u.active, u.language])).toEqual([
        ['admin', 'ADMIN', null, true, 'es'],
        ['vendedor.a', 'SELLER', result.branchId, true, 'es'],
        ['vendedor.b', 'SELLER', result.branchId, true, 'es'],
      ]);
      for (const user of users) {
        expect(user.password_hash).toMatch(/^\$argon2id\$/);
        expect(await verify(user.password_hash, 'secret-pw')).toBe(true);
        expect(await verify(user.password_hash, 'wrong')).toBe(false);
      }

      const branch = await trx.selectFrom('branch').selectAll().executeTakeFirstOrThrow();
      expect([branch.code, branch.name]).toEqual([SEED_DATA.branch.code, SEED_DATA.branch.name]);
      expect((await trx.selectFrom('lottery').select('name').execute()).map((l) => l.name)).toEqual([SEED_DATA.lotteryName]);
    });
  });

  it('defaults the draw date to today in Santo Domingo', async () => {
    await inRollback(db, async (trx) => {
      const { drawId } = await seed(trx, { password: 'x', drawStatus: 'DRAFT' });
      const row = await trx
        .selectFrom('draw')
        .select((eb) => [
          eb.ref('status').as('status'),
          eb.ref('opened_at').as('opened_at'),
          // local date of open_at vs local date of now()
          eb.fn<string>('to_char', [eb.fn('timezone', [eb.val('America/Santo_Domingo'), eb.ref('open_at')]), eb.val('YYYY-MM-DD HH24:MI')]).as('local_open'),
          eb.fn<string>('to_char', [eb.fn('timezone', [eb.val('America/Santo_Domingo'), eb.fn('now')]), eb.val('YYYY-MM-DD')]).as('local_today'),
        ])
        .where('id', '=', drawId)
        .executeTakeFirstOrThrow();
      expect(row.status).toBe('DRAFT');
      expect(row.opened_at).toBeNull();
      expect(row.local_open).toBe(`${row.local_today} 08:00`);
    });
  });

  it('rejects a malformed date', async () => {
    await expect(seed(db, { password: 'x', date: '29/12/2026' })).rejects.toThrow(/YYYY-MM-DD/);
  });

  it('openNowForMinutes: a demo draw on sale right now (opened a minute ago, cut-off N minutes ahead)', async () => {
    await inRollback(db, async (trx) => {
      const result = await seed(trx, { password: 'secret-pw', openNowForMinutes: 240 });
      const draw = await trx
        .selectFrom('draw')
        .select((eb) => [
          'status',
          eb(eb.ref('open_at'), '=', sql<Date>`date_trunc('second', now()) - interval '1 minute'`).as('open_ok'),
          eb(eb.ref('cutoff_at'), '=', sql<Date>`date_trunc('second', now()) + interval '240 minutes'`).as('cutoff_ok'),
          eb(eb.ref('draw_at'), '=', sql<Date>`date_trunc('second', now()) + interval '250 minutes'`).as('draw_ok'),
        ])
        .where('id', '=', result.drawId)
        .executeTakeFirstOrThrow();
      expect(draw).toEqual({ status: 'OPEN', open_ok: true, cutoff_ok: true, draw_ok: true });
      await expect(seed(trx, { password: 'secret-pw', openNowForMinutes: 0 })).rejects.toThrow(RangeError);
    });
  });
});
