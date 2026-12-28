import { hash } from '@node-rs/argon2';
import { pesosToCentavos, validatePayoutTable, type PayoutTable } from '@lottery/rules-core';
import { sql, type Kysely } from 'kysely';
import type { Database } from './schema';

/** The operator's time zone: UTC−4 all year, no daylight saving. Times are stored in UTC. */
export const LOCAL_TIME_ZONE = 'America/Santo_Domingo';

/** Seed payouts from the brief. */
export const SEED_PAYOUTS: PayoutTable = {
  single: { first: 60n, second: 8n, third: 4n },
  pair: { firstSecond: 1000n, firstThird: 1000n, secondThird: 100n },
  triple: { all: 20000n, twoOfThree: 100n, twoOfThreeEnabled: true },
};

export const SEED_DATA = {
  lotteryName: 'Lotería Demo',
  branch: { code: 'SUC-01', name: 'Sucursal Principal' },
  admin: { username: 'admin', displayName: 'Administrador' },
  sellers: [
    { username: 'vendedor.a', displayName: 'Vendedor A' },
    { username: 'vendedor.b', displayName: 'Vendedor B' },
  ],
  /** Local times on the draw date. */
  times: { open: '08:00', cutoff: '12:50', draw: '13:00' },
  /** Default limit per key, for every bet type. */
  defaultLimit: pesosToCentavos(20),
  drawTotalLimit: pesosToCentavos(50_000),
} as const;

export interface SeedOptions {
  /** Password for the seeded users: one for all (local development and tests), or one per username. */
  readonly password: string | ((username: string) => string);
  /** Draw date, YYYY-MM-DD, in local time. Default: today in Santo Domingo, by the database clock. */
  readonly date?: string;
  /**
   * Demo only: instead of 08:00 / 12:50 / 13:00, a draw that is open for sale NOW (opened a minute
   * ago by the database clock) and cuts off this many minutes from now; draw time 10 minutes later.
   */
  readonly openNowForMinutes?: number;
  /** Default OPEN, so sellers can sell right away. */
  readonly drawStatus?: 'DRAFT' | 'OPEN';
}

export interface SeedResult {
  readonly lotteryId: string;
  readonly branchId: string;
  readonly adminId: string;
  readonly sellerIds: readonly string[];
  readonly drawId: string;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** A local date + local time in Santo Domingo, as a timestamptz expression. */
export function localTimestamp(date: string | null, time: string) {
  const day = date === null ? sql`(now() AT TIME ZONE ${LOCAL_TIME_ZONE})::date` : sql`${date}::date`;
  return sql<Date>`((${day} + ${time}::time) AT TIME ZONE ${LOCAL_TIME_ZONE})`;
}

/** Inserts the demo data into an empty database. Run inside a transaction. */
export async function seed(db: Kysely<Database>, options: SeedOptions): Promise<SeedResult> {
  if (options.date !== undefined && !DATE_PATTERN.test(options.date)) {
    throw new RangeError(`date must be YYYY-MM-DD, got ${options.date}`);
  }
  if (!validatePayoutTable(SEED_PAYOUTS).ok) throw new Error('invalid seed payouts');
  if (options.openNowForMinutes !== undefined) {
    if (options.date !== undefined) throw new RangeError('give either date or openNowForMinutes, not both');
    if (!Number.isInteger(options.openNowForMinutes) || options.openNowForMinutes < 1 || options.openNowForMinutes > 24 * 60) {
      throw new RangeError(`openNowForMinutes must be 1-1440, got ${options.openNowForMinutes}`);
    }
  }
  const date = options.date ?? null;
  const status = options.drawStatus ?? 'OPEN';
  const nowSecond = sql<Date>`date_trunc('second', now())`;
  const schedule =
    options.openNowForMinutes === undefined
      ? { open_at: localTimestamp(date, SEED_DATA.times.open), cutoff_at: localTimestamp(date, SEED_DATA.times.cutoff), draw_at: localTimestamp(date, SEED_DATA.times.draw) }
      : {
          open_at: sql<Date>`${nowSecond} - interval '1 minute'`,
          cutoff_at: sql<Date>`${nowSecond} + make_interval(mins => ${options.openNowForMinutes})`,
          draw_at: sql<Date>`${nowSecond} + make_interval(mins => ${options.openNowForMinutes + 10})`,
        };
  // Hash each distinct password once (argon2 is deliberately slow; tests seed often).
  const hashes = new Map<string, Promise<string>>();
  const passwordFor = (username: string) => {
    const password = typeof options.password === 'string' ? options.password : options.password(username);
    let hashed = hashes.get(password);
    if (!hashed) {
      hashed = hash(password);
      hashes.set(password, hashed);
    }
    return hashed;
  };

  const lottery = await db.insertInto('lottery').values({ name: SEED_DATA.lotteryName }).returning('id').executeTakeFirstOrThrow();
  const branch = await db.insertInto('branch').values(SEED_DATA.branch).returning('id').executeTakeFirstOrThrow();
  const admin = await db
    .insertInto('app_user')
    .values({ username: SEED_DATA.admin.username, display_name: SEED_DATA.admin.displayName, role: 'ADMIN', password_hash: await passwordFor(SEED_DATA.admin.username), branch_id: null })
    .returning('id')
    .executeTakeFirstOrThrow();
  const sellers = await db
    .insertInto('app_user')
    .values(
      await Promise.all(
        SEED_DATA.sellers.map(async (s) => ({ username: s.username, display_name: s.displayName, role: 'SELLER' as const, password_hash: await passwordFor(s.username), branch_id: branch.id })),
      ),
    )
    .returning('id')
    .execute();

  const { single, pair, triple } = SEED_PAYOUTS;
  const draw = await db
    .insertInto('draw')
    .values({
      lottery_id: lottery.id,
      status,
      ...schedule,
      single_first: single.first,
      single_second: single.second,
      single_third: single.third,
      pair_first_second: pair.firstSecond,
      pair_first_third: pair.firstThird,
      pair_second_third: pair.secondThird,
      triple_all: triple.all,
      triple_two_of_three: triple.twoOfThree,
      triple_two_of_three_enabled: triple.twoOfThreeEnabled,
      default_limit_single: SEED_DATA.defaultLimit,
      default_limit_pair: SEED_DATA.defaultLimit,
      default_limit_triple: SEED_DATA.defaultLimit,
      opened_at: status === 'OPEN' ? sql<Date>`now()` : null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db.insertInto('draw_total_counter').values({ draw_id: draw.id, limit_amount: SEED_DATA.drawTotalLimit }).execute();

  return { lotteryId: lottery.id, branchId: branch.id, adminId: admin.id, sellerIds: sellers.map((s) => s.id), drawId: draw.id };
}
