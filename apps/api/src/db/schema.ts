/**
 * Kysely table types for migrations/*.sql. Keep in step with the SQL: every bigint column is
 * `bigint` here, and the pool's type parsers (./types.ts) guarantee that at runtime.
 */
import type { ColumnType, Generated, Insertable, Selectable } from 'kysely';
import type { BetType, DrawStatus } from '@lottery/rules-core';

type Timestamp = ColumnType<Date, Date | string, Date | string>;
type GeneratedTimestamp = ColumnType<Date, Date | string | undefined, Date | string>;

export type UserRole = 'ADMIN' | 'SELLER' | 'MANAGER';
export type LanguageCode = 'es' | 'en';

export interface LotteryTable {
  id: Generated<string>;
  name: string;
  created_at: GeneratedTimestamp;
}

export interface BranchTable {
  id: Generated<string>;
  code: string;
  name: string;
  created_at: GeneratedTimestamp;
}

export interface AppUserTable {
  id: Generated<string>;
  username: string;
  password_hash: string;
  display_name: string;
  role: UserRole;
  branch_id: string | null;
  active: Generated<boolean>;
  language: Generated<LanguageCode>;
  created_at: GeneratedTimestamp;
  /** Seller's commission in basis points (1000 = 10 %), migration 0008. */
  commission_bp: Generated<number>;
  /** The seller's manager (a MANAGER user), migration 0008. */
  manager_id: string | null;
}

export interface DrawTable {
  id: Generated<string>;
  lottery_id: string;
  status: Generated<DrawStatus>;
  open_at: Timestamp;
  cutoff_at: Timestamp;
  draw_at: Timestamp;
  single_first: bigint;
  single_second: bigint;
  single_third: bigint;
  pair_first_second: bigint;
  pair_first_third: bigint;
  pair_second_third: bigint;
  triple_all: bigint;
  triple_two_of_three: bigint;
  triple_two_of_three_enabled: boolean;
  default_limit_single: bigint;
  default_limit_pair: bigint;
  default_limit_triple: bigint;
  result_1: number | null;
  result_2: number | null;
  result_3: number | null;
  opened_at: Timestamp | null;
  closed_at: Timestamp | null;
  results_entered_at: Timestamp | null;
  created_at: GeneratedTimestamp;
}

export interface DrawTotalCounterTable {
  draw_id: string;
  limit_amount: bigint;
  consumed: Generated<bigint>;
}

export interface LimitCounterTable {
  draw_id: string;
  key_id: string;
  bet_type: BetType;
  numbers: number[];
  limit_amount: bigint;
  consumed: Generated<bigint>;
  is_override: Generated<boolean>;
}

export interface TicketTable {
  id: Generated<string>;
  code: string;
  draw_id: string;
  seller_id: string;
  branch_id: string;
  idempotency_key: string;
  total_stake: bigint;
  sold_at: Timestamp;
  prize: bigint | null;
  paid_at: Timestamp | null;
  paid_by: string | null;
  /** The seller's language at the sale; every print of the ticket uses it (migration 0004). */
  language: LanguageCode;
  /** The seller's commission on this ticket, fixed at the sale (migration 0008). */
  commission: Generated<bigint>;
  /** Tickets sold together on several draws share it (migration 0008). */
  group_id: string | null;
  cancelled_at: Timestamp | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
}

export interface TicketLineTable {
  ticket_id: string;
  line_index: number;
  bet_type: BetType;
  numbers: number[];
  limit_key_id: string;
  stake: bigint;
  single_first: bigint | null;
  single_second: bigint | null;
  single_third: bigint | null;
  pair_first_second: bigint | null;
  pair_first_third: bigint | null;
  pair_second_third: bigint | null;
  triple_all: bigint | null;
  triple_two_of_three: bigint | null;
  triple_two_of_three_enabled: boolean | null;
  prize: bigint | null;
}

export interface SessionTable {
  token_hash: string;
  user_id: string;
  created_at: GeneratedTimestamp;
  expires_at: Timestamp;
}

/** One row per print of a ticket; the first is the original, the rest are copies (migration 0004). */
export interface TicketPrintTable {
  id: Generated<string>;
  ticket_id: string;
  printed_by: string;
  printed_at: GeneratedTimestamp;
  is_copy: boolean;
}

export interface Database {
  lottery: LotteryTable;
  branch: BranchTable;
  app_user: AppUserTable;
  draw: DrawTable;
  draw_total_counter: DrawTotalCounterTable;
  limit_counter: LimitCounterTable;
  ticket: TicketTable;
  ticket_line: TicketLineTable;
  session: SessionTable;
  ticket_print: TicketPrintTable;
}

export type DrawRow = Selectable<DrawTable>;
export type NewDraw = Insertable<DrawTable>;
export type TicketRow = Selectable<TicketTable>;
export type TicketLineRow = Selectable<TicketLineTable>;
export type NewTicketLine = Insertable<TicketLineTable>;
