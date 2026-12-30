import { BET_TYPES } from '@lottery/rules-core';
import { z } from 'zod';
import { apiError } from './errors';

/** A non-negative amount in centavos (or a payout multiplier), sent as a string of digits. */
export const bigintString = z
  .string()
  .regex(/^\d{1,18}$/)
  .transform((value) => BigInt(value));

export const uuid = z.uuid();

/** An instant with an explicit UTC offset, e.g. "2026-12-29T08:00:00-04:00". Parsed to epoch ms. */
export const instant = z.iso.datetime({ offset: true }).transform((value) => Date.parse(value));

export const betType = z.enum(BET_TYPES);
const betNumbers = z.array(z.number()).max(10);

export const languageSchema = z.enum(['es', 'en']);

export const loginBody = z.strictObject({ username: z.string().min(1).max(100), password: z.string().min(1).max(200) });
export const languageBody = z.strictObject({ language: languageSchema });

export const lotteryBody = z.strictObject({ name: z.string().trim().min(1).max(100) });
export const branchBody = z.strictObject({ code: z.string().trim().min(1).max(20), name: z.string().trim().min(1).max(100) });
export const sellerBody = z.strictObject({
  displayName: z.string().trim().min(1).max(100),
  // Stored lower-case: logins ignore case, so two usernames differing only in case would clash.
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/),
  // Q17: at least 8 characters. (Login accepts any length, so it never reveals the policy.)
  password: z.string().min(8).max(200),
  branchId: uuid,
  /** Commission in basis points (1000 = 10 %), 0 to 10000. */
  commissionBp: z.number().int().min(0).max(10_000).optional(),
  managerId: uuid.nullable().optional(),
});
export const sellerPatchBody = z
  .strictObject({
    active: z.boolean().optional(),
    commissionBp: z.number().int().min(0).max(10_000).optional(),
    managerId: uuid.nullable().optional(),
  })
  .refine((b) => b.active !== undefined || b.commissionBp !== undefined || b.managerId !== undefined, { message: 'nothing to change' });

export const managerBody = z.strictObject({
  displayName: z.string().trim().min(1).max(100),
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/),
  password: z.string().min(8).max(200),
});
export const managerPatchBody = z.strictObject({ active: z.boolean() });

export const cancelBody = z.strictObject({ reason: z.string().trim().max(200).optional() }).optional();
export const teamQuery = z.strictObject({ drawId: uuid.optional() });

const payoutsSchema = z.strictObject({
  single: z.strictObject({ first: bigintString, second: bigintString, third: bigintString }),
  pair: z.strictObject({ firstSecond: bigintString, firstThird: bigintString, secondThird: bigintString }),
  triple: z.strictObject({ all: bigintString, twoOfThree: bigintString, twoOfThreeEnabled: z.boolean() }),
});

export const drawBody = z.strictObject({
  lotteryId: uuid,
  openAt: instant,
  cutoffAt: instant,
  drawAt: instant,
  payouts: payoutsSchema,
  defaultLimits: z.strictObject({ SINGLE: bigintString, PAIR: bigintString, TRIPLE: bigintString }),
  totalLimit: bigintString,
});
export type DrawInput = z.infer<typeof drawBody>;

/** D-8: new times for a draw (DRAFT, or OPEN before its opening time). */
export const scheduleBody = z.strictObject({ openAt: instant, cutoffAt: instant, drawAt: instant });
export type ScheduleInput = z.infer<typeof scheduleBody>;

export const drawListQuery = z.strictObject({ date: z.iso.date().optional() });

export const keyLimitBody = z.strictObject({ betType, numbers: betNumbers, limit: bigintString });
export const limitBody = z.strictObject({ limit: bigintString });

export const resultsBody = z.strictObject({ results: z.array(z.number()).max(10) });

export const saleBody = z.strictObject({
  drawId: uuid,
  /** C-11: the same lines on these other draws too, one ticket each, printed together. */
  alsoDrawIds: z.array(uuid).max(9).optional(),
  idempotencyKey: uuid,
  lines: z.array(z.strictObject({ betType, numbers: betNumbers, stake: bigintString })).max(1000),
});
export type SaleInput = z.infer<typeof saleBody>;

export const idParams = z.strictObject({ id: uuid });
export const betTypeParams = z.strictObject({ id: uuid, betType });
export const codeParams = z.strictObject({ code: z.string().min(1).max(40) });
export const myTicketsQuery = z.strictObject({ drawId: uuid });

/** Parses input with a schema; malformed input is INVALID_REQUEST with the failing paths. */
export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw apiError('INVALID_REQUEST', { issues: result.error.issues.map((issue) => issue.path.join('.') || '(root)') });
  }
  return result.data;
}
