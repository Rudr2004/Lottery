import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { sql, type Kysely } from 'kysely';
import { apiError } from '../http/errors';
import type { Database, LanguageCode, UserRole } from '../db/schema';

export interface SessionUser {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly role: UserRole;
  readonly language: LanguageCode;
  readonly branch: { readonly id: string; readonly code: string; readonly name: string } | null;
}

export const SESSION_HOURS = 12;

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

let dummyHash: Promise<string> | undefined;
/** Verifies against a throwaway hash so an unknown username costs as much time as a wrong password. */
const burnVerify = async (password: string): Promise<void> => {
  dummyHash ??= hash('not-a-real-password-for-timing');
  await verify(await dummyHash, password);
};

function userQuery(db: Kysely<Database>) {
  return db
    .selectFrom('app_user as u')
    .leftJoin('branch as b', 'b.id', 'u.branch_id')
    .select(['u.id', 'u.username', 'u.display_name', 'u.role', 'u.language', 'u.active', 'u.password_hash', 'b.id as branch_id', 'b.code as branch_code', 'b.name as branch_name']);
}

type UserRow = Awaited<ReturnType<ReturnType<typeof userQuery>['executeTakeFirstOrThrow']>>;

function toSessionUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    language: row.language,
    branch: row.branch_id && row.branch_code && row.branch_name ? { id: row.branch_id, code: row.branch_code, name: row.branch_name } : null,
  };
}

/**
 * Checks the credentials and opens a session. A wrong username or password gives the same
 * AUTH_INVALID; only with the right password does a deactivated seller learn SELLER_INACTIVE.
 */
export async function login(db: Kysely<Database>, username: string, password: string): Promise<{ token: string; user: SessionUser }> {
  const row = await userQuery(db).where('u.username', '=', username.trim().toLowerCase()).executeTakeFirst();
  if (!row) {
    await burnVerify(password);
    throw apiError('AUTH_INVALID');
  }
  if (!(await verify(row.password_hash, password))) throw apiError('AUTH_INVALID');
  if (!row.active) throw apiError('SELLER_INACTIVE');

  const token = randomBytes(32).toString('base64url');
  await db
    .insertInto('session')
    .values({ token_hash: hashToken(token), user_id: row.id, expires_at: sql<Date>`now() + make_interval(hours => ${SESSION_HOURS})` })
    .execute();
  return { token, user: toSessionUser(row) };
}

/**
 * The user behind a session token, re-read on every request: a deactivated user is rejected at once
 * (Q12) and their sessions are removed.
 */
export async function authenticate(db: Kysely<Database>, token: string): Promise<SessionUser | null> {
  const row = await userQuery(db)
    .innerJoin('session as s', 's.user_id', 'u.id')
    .where('s.token_hash', '=', hashToken(token))
    .where('s.expires_at', '>', sql<Date>`now()`)
    .executeTakeFirst();
  if (!row) return null;
  if (!row.active) {
    await db.deleteFrom('session').where('user_id', '=', row.id).execute();
    throw apiError('SELLER_INACTIVE');
  }
  return toSessionUser(row);
}

export async function logout(db: Kysely<Database>, token: string): Promise<void> {
  await db.deleteFrom('session').where('token_hash', '=', hashToken(token)).execute();
}

export async function setLanguage(db: Kysely<Database>, userId: string, language: LanguageCode): Promise<void> {
  await db.updateTable('app_user').set({ language }).where('id', '=', userId).execute();
}

export const hashPassword = (password: string): Promise<string> => hash(password);
