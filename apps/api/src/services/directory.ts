import type { Kysely } from 'kysely';
import type { Database } from '../db/schema';
import { apiError } from '../http/errors';
import { hashPassword } from './auth';

export const listLotteries = (db: Kysely<Database>) => db.selectFrom('lottery').select(['id', 'name', 'created_at as createdAt']).orderBy('name').execute();

export const createLottery = (db: Kysely<Database>, name: string) =>
  db.insertInto('lottery').values({ name }).returning(['id', 'name', 'created_at as createdAt']).executeTakeFirstOrThrow();

export const listBranches = (db: Kysely<Database>) => db.selectFrom('branch').select(['id', 'code', 'name', 'created_at as createdAt']).orderBy('code').execute();

export const createBranch = (db: Kysely<Database>, code: string, name: string) =>
  db.insertInto('branch').values({ code, name }).returning(['id', 'code', 'name', 'created_at as createdAt']).executeTakeFirstOrThrow();

function sellerQuery(db: Kysely<Database>) {
  return db
    .selectFrom('app_user as u')
    .innerJoin('branch as b', 'b.id', 'u.branch_id')
    .leftJoin('app_user as m', 'm.id', 'u.manager_id')
    .select([
      'u.id',
      'u.username',
      'u.display_name as displayName',
      'u.active',
      'b.id as branchId',
      'b.code as branchCode',
      'b.name as branchName',
      'u.commission_bp as commissionBp',
      'm.id as managerId',
      'm.display_name as managerName',
    ])
    .where('u.role', '=', 'SELLER');
}

export const listSellers = (db: Kysely<Database>) => sellerQuery(db).orderBy('u.display_name').execute();

/** A manager to put a seller under must exist and be a manager (the database checks this too). */
async function assertManager(db: Kysely<Database>, managerId: string | null | undefined): Promise<void> {
  if (!managerId) return;
  const row = await db.selectFrom('app_user').select('id').where('id', '=', managerId).where('role', '=', 'MANAGER').executeTakeFirst();
  if (!row) throw apiError('NOT_FOUND');
}

export async function createSeller(
  db: Kysely<Database>,
  input: { displayName: string; username: string; password: string; branchId: string; commissionBp?: number | undefined; managerId?: string | null | undefined },
) {
  const branch = await db.selectFrom('branch').select('id').where('id', '=', input.branchId).executeTakeFirst();
  if (!branch) throw apiError('NOT_FOUND');
  await assertManager(db, input.managerId);
  const user = await db
    .insertInto('app_user')
    .values({
      username: input.username,
      display_name: input.displayName,
      password_hash: await hashPassword(input.password),
      role: 'SELLER',
      branch_id: input.branchId,
      commission_bp: input.commissionBp ?? 0,
      manager_id: input.managerId ?? null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return sellerQuery(db).where('u.id', '=', user.id).executeTakeFirstOrThrow();
}

/**
 * Changes a seller: active or not, commission rate (new sales only; sold tickets keep theirs) and
 * manager. A deactivated seller's sessions end at their next request.
 */
export async function updateSeller(db: Kysely<Database>, id: string, patch: { active?: boolean | undefined; commissionBp?: number | undefined; managerId?: string | null | undefined }) {
  await assertManager(db, patch.managerId);
  const result = await db
    .updateTable('app_user')
    .set({
      ...(patch.active !== undefined ? { active: patch.active } : {}),
      ...(patch.commissionBp !== undefined ? { commission_bp: patch.commissionBp } : {}),
      ...(patch.managerId !== undefined ? { manager_id: patch.managerId } : {}),
    })
    .where('id', '=', id)
    .where('role', '=', 'SELLER')
    .executeTakeFirst();
  if (result.numUpdatedRows === 0n) throw apiError('NOT_FOUND');
  if (patch.active === false) await db.deleteFrom('session').where('user_id', '=', id).execute();
  return sellerQuery(db).where('u.id', '=', id).executeTakeFirstOrThrow();
}

/** Activate or deactivate a seller. */
export const setSellerActive = (db: Kysely<Database>, id: string, active: boolean) => updateSeller(db, id, { active });

// --- Managers (C-12): a manager is in charge of a group of sellers; no branch of their own. -----

function managerQuery(db: Kysely<Database>) {
  return db
    .selectFrom('app_user as u')
    .select((eb) => [
      'u.id',
      'u.username',
      'u.display_name as displayName',
      'u.active',
      eb.selectFrom('app_user as s').select((e) => e.fn.countAll<string>().as('n')).whereRef('s.manager_id', '=', 'u.id').as('sellers'),
    ])
    .where('u.role', '=', 'MANAGER');
}

const toManager = (r: { id: string; username: string; displayName: string; active: boolean; sellers: string | null }) => ({ ...r, sellers: Number(r.sellers ?? 0) });

export const listManagers = async (db: Kysely<Database>) => (await managerQuery(db).orderBy('u.display_name').execute()).map(toManager);

export async function createManager(db: Kysely<Database>, input: { displayName: string; username: string; password: string }) {
  const user = await db
    .insertInto('app_user')
    .values({ username: input.username, display_name: input.displayName, password_hash: await hashPassword(input.password), role: 'MANAGER', branch_id: null })
    .returning('id')
    .executeTakeFirstOrThrow();
  return toManager(await managerQuery(db).where('u.id', '=', user.id).executeTakeFirstOrThrow());
}

export async function setManagerActive(db: Kysely<Database>, id: string, active: boolean) {
  const result = await db.updateTable('app_user').set({ active }).where('id', '=', id).where('role', '=', 'MANAGER').executeTakeFirst();
  if (result.numUpdatedRows === 0n) throw apiError('NOT_FOUND');
  if (!active) await db.deleteFrom('session').where('user_id', '=', id).execute();
  return toManager(await managerQuery(db).where('u.id', '=', id).executeTakeFirstOrThrow());
}
