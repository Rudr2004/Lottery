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
    .select(['u.id', 'u.username', 'u.display_name as displayName', 'u.active', 'b.id as branchId', 'b.code as branchCode', 'b.name as branchName'])
    .where('u.role', '=', 'SELLER');
}

export const listSellers = (db: Kysely<Database>) => sellerQuery(db).orderBy('u.display_name').execute();

export async function createSeller(db: Kysely<Database>, input: { displayName: string; username: string; password: string; branchId: string }) {
  const branch = await db.selectFrom('branch').select('id').where('id', '=', input.branchId).executeTakeFirst();
  if (!branch) throw apiError('NOT_FOUND');
  const user = await db
    .insertInto('app_user')
    .values({ username: input.username, display_name: input.displayName, password_hash: await hashPassword(input.password), role: 'SELLER', branch_id: input.branchId })
    .returning('id')
    .executeTakeFirstOrThrow();
  return sellerQuery(db).where('u.id', '=', user.id).executeTakeFirstOrThrow();
}

/** Activate or deactivate a seller. A deactivated seller's sessions end at their next request. */
export async function setSellerActive(db: Kysely<Database>, id: string, active: boolean) {
  const result = await db.updateTable('app_user').set({ active }).where('id', '=', id).where('role', '=', 'SELLER').executeTakeFirst();
  if (result.numUpdatedRows === 0n) throw apiError('NOT_FOUND');
  if (!active) await db.deleteFrom('session').where('user_id', '=', id).execute();
  return sellerQuery(db).where('u.id', '=', id).executeTakeFirstOrThrow();
}
