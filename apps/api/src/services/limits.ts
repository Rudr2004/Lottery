import {
  available,
  checkLimitChange,
  effectiveLimit,
  limitKey,
  validateLine,
  type BetType,
  type LimitChangeError,
  type RulesSettings,
} from '@lottery/rules-core';
import type { Kysely } from 'kysely';
import type { Database } from '../db/schema';
import { apiError } from '../http/errors';
import { getDraw, lockDraw } from './draws';

export interface KeyUsage {
  readonly keyId: string;
  readonly betType: BetType;
  readonly numbers: readonly number[];
  readonly limit: bigint;
  readonly consumed: bigint;
  readonly available: bigint;
  /** consumed / limit, in percent with two decimals (display only, not money). */
  readonly percentUsed: number;
  readonly isOverride: boolean;
}

function percent(consumed: bigint, limit: bigint): number {
  const basisPoints = (consumed * 10_000n) / limit;
  return Number(basisPoints) / 100;
}

/** The limits screen (A3): draw total, defaults, and every key with a counter, most used first. */
export async function limitUsage(db: Kysely<Database>, drawId: string) {
  const draw = await getDraw(db, drawId);
  const rows = await db.selectFrom('limit_counter').selectAll().where('draw_id', '=', drawId).execute();
  const keys: KeyUsage[] = rows
    .map((r) => ({
      keyId: r.key_id,
      betType: r.bet_type,
      numbers: r.numbers,
      limit: r.limit_amount,
      consumed: r.consumed,
      available: available({ limit: r.limit_amount, consumed: r.consumed }),
      percentUsed: percent(r.consumed, r.limit_amount),
      isOverride: r.is_override,
    }))
    .sort((a, b) => b.percentUsed - a.percentUsed || (a.keyId < b.keyId ? -1 : 1));
  return { drawId, status: draw.status, total: draw.total, defaultLimits: draw.defaultLimits, keys };
}

function limitChangeError(code: LimitChangeError, consumed: bigint) {
  return code === 'LIMIT_BELOW_CONSUMED' ? apiError(code, { consumed }) : apiError(code);
}

/**
 * Sets (or raises/lowers) the limit of one key, as an admin override. Lock order: draw FOR SHARE,
 * then the key's counter FOR UPDATE (C-3, C-8). CHECK (consumed <= limit_amount) still applies.
 */
export async function setKeyLimit(db: Kysely<Database>, drawId: string, betType: BetType, numbers: readonly number[], limit: bigint, settings: RulesSettings) {
  const line = validateLine({ betType, numbers, stake: 100n }, settings);
  if (!line.ok) throw apiError(line.error[0]!);
  const key = limitKey(line.value.betType, line.value.numbers);

  await db.transaction().execute(async (trx) => {
    const draw = await lockDraw(trx, drawId, 'share');
    const defaults = { SINGLE: draw.default_limit_single, PAIR: draw.default_limit_pair, TRIPLE: draw.default_limit_triple };
    await trx
      .insertInto('limit_counter')
      .values({ draw_id: drawId, key_id: key.id, bet_type: key.betType, numbers: [...key.numbers], limit_amount: effectiveLimit(key.betType, defaults) })
      .onConflict((oc) => oc.doNothing())
      .execute();
    const counter = await trx.selectFrom('limit_counter').select(['limit_amount', 'consumed']).where('draw_id', '=', drawId).where('key_id', '=', key.id).forUpdate().executeTakeFirstOrThrow();
    const change = checkLimitChange({ drawStatus: draw.status, currentLimit: counter.limit_amount, proposedLimit: limit, consumed: counter.consumed }, settings);
    if (!change.ok) throw limitChangeError(change.error, counter.consumed);
    await trx.updateTable('limit_counter').set({ limit_amount: limit, is_override: true }).where('draw_id', '=', drawId).where('key_id', '=', key.id).execute();
  });
  return limitUsage(db, drawId);
}

/**
 * Changes a bet type's default limit. Applies to every key of that type without an override,
 * including keys that already have sales (Q7); rejected if any of them would go below what is sold.
 * Locks: draw FOR UPDATE (its default changes), then the affected counters in key order.
 */
export async function setDefaultLimit(db: Kysely<Database>, drawId: string, betType: BetType, limit: bigint, settings: RulesSettings) {
  await db.transaction().execute(async (trx) => {
    const draw = await lockDraw(trx, drawId, 'update');
    const column = betType === 'SINGLE' ? 'default_limit_single' : betType === 'PAIR' ? 'default_limit_pair' : 'default_limit_triple';
    const current = draw[column];
    const counters = await trx
      .selectFrom('limit_counter')
      .select(['key_id', 'consumed'])
      .where('draw_id', '=', drawId)
      .where('bet_type', '=', betType)
      .where('is_override', '=', false)
      .orderBy('key_id')
      .forUpdate()
      .execute();
    const mostSold = counters.reduce((max, c) => (c.consumed > max ? c.consumed : max), 0n);
    const change = checkLimitChange({ drawStatus: draw.status, currentLimit: current, proposedLimit: limit, consumed: mostSold }, settings);
    if (!change.ok) throw limitChangeError(change.error, mostSold);
    await trx.updateTable('draw').set({ [column]: limit }).where('id', '=', drawId).execute();
    await trx.updateTable('limit_counter').set({ limit_amount: limit }).where('draw_id', '=', drawId).where('bet_type', '=', betType).where('is_override', '=', false).execute();
  });
  return limitUsage(db, drawId);
}

/** Changes the draw total limit. Locks: draw FOR SHARE, then the total counter FOR UPDATE. */
export async function setTotalLimit(db: Kysely<Database>, drawId: string, limit: bigint, settings: RulesSettings) {
  await db.transaction().execute(async (trx) => {
    const draw = await lockDraw(trx, drawId, 'share');
    const total = await trx.selectFrom('draw_total_counter').select(['limit_amount', 'consumed']).where('draw_id', '=', drawId).forUpdate().executeTakeFirstOrThrow();
    const change = checkLimitChange({ drawStatus: draw.status, currentLimit: total.limit_amount, proposedLimit: limit, consumed: total.consumed }, settings);
    if (!change.ok) throw limitChangeError(change.error, total.consumed);
    await trx.updateTable('draw_total_counter').set({ limit_amount: limit }).where('draw_id', '=', drawId).execute();
  });
  return limitUsage(db, drawId);
}
