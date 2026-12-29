/** Shapes of the API's JSON. Money is always a string of centavos; instants are ISO 8601 UTC strings. */
import type { ErrorCode } from '@lottery/rules-core';

export type Money = string;
export type Role = 'ADMIN' | 'SELLER';
export type Language = 'es' | 'en';
export type BetType = 'SINGLE' | 'PAIR' | 'TRIPLE';
export type DrawStatus = 'DRAFT' | 'OPEN' | 'CLOSED' | 'RESULTS_ENTERED';

export interface Branch {
  id: string;
  code: string;
  name: string;
}

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  language: Language;
  branch: Branch | null;
}

export interface Payouts {
  single: { first: string; second: string; third: string };
  pair: { firstSecond: string; firstThird: string; secondThird: string };
  triple: { all: string; twoOfThree: string; twoOfThreeEnabled: boolean };
}

export interface DefaultLimits {
  SINGLE: Money;
  PAIR: Money;
  TRIPLE: Money;
}

export interface Draw {
  id: string;
  lottery: { id: string; name: string };
  status: DrawStatus;
  openAt: string;
  cutoffAt: string;
  drawAt: string;
  payouts: Payouts;
  defaultLimits: DefaultLimits;
  total: { limit: Money; consumed: Money; available: Money };
  results: [number, number, number] | null;
  openedAt: string | null;
  closedAt: string | null;
  resultsEnteredAt: string | null;
}

export type Potential =
  | { betType: 'SINGLE'; first: Money; second: Money; third: Money; max: Money }
  | { betType: 'PAIR'; firstSecond: Money; firstThird: Money; secondThird: Money; max: Money }
  | { betType: 'TRIPLE'; all: Money; twoOfThree: Money | null; max: Money };

export interface TicketLine {
  lineIndex: number;
  betType: BetType;
  numbers: number[];
  stake: Money;
  potential: Potential;
  prize: Money | null;
}

export interface Ticket {
  id: string;
  code: string;
  draw: { id: string; lotteryName: string; status: DrawStatus; cutoffAt: string; drawAt: string; results: [number, number, number] | null };
  branch: Branch;
  seller: { id: string; displayName: string };
  soldAt: string;
  totalStake: Money;
  prize: Money | null;
  payment: { paidAt: string; paidBy: { id: string; displayName: string } } | null;
  lines: TicketLine[];
  /** Every print uses this language: the seller's language at the sale. */
  language: 'es' | 'en';
  /** The original has been printed; the next print is a copy. */
  printed: boolean;
}

export interface PrintRecord {
  id: string;
  isCopy: boolean;
  printedAt: string;
  printedBy: { id: string; displayName: string };
}

/** POST /api/tickets/:code/print */
export interface PrintResponse {
  ticket: Ticket;
  print: PrintRecord;
  business: { name: string };
}

export interface KeyUsage {
  keyId: string;
  betType: BetType;
  numbers: number[];
  limit: Money;
  consumed: Money;
  available: Money;
  percentUsed: number;
  isOverride: boolean;
}

export interface LimitUsage {
  drawId: string;
  status: DrawStatus;
  total: { limit: Money; consumed: Money; available: Money };
  defaultLimits: DefaultLimits;
  keys: KeyUsage[];
}

/** How much is bet on one number in a draw (D86): a play's whole stake counts toward each of its numbers. */
export interface NumberExposure {
  number: number;
  lines: number;
  single: Money;
  pair: Money;
  triple: Money;
  total: Money;
  singleIfFirst: Money;
}

export interface PrizeSummary {
  results: [number, number, number];
  tickets: number;
  winningTickets: number;
  totalPayout: Money;
}

export interface Winners {
  tickets: Ticket[];
  totals: { winningTickets: number; totalPayout: Money; paid: Money; unpaid: Money };
}

export interface ReportTotals {
  tickets: number;
  sales: Money;
  prizes: Money;
  prizesPaid: Money;
  net: Money;
}

export interface Report {
  draw: { id: string; lotteryName: string; status: DrawStatus; drawAt: string; results: [number, number, number] | null };
  bySeller: (ReportTotals & { sellerId: string; branchId: string; sellerName: string; branchName: string })[];
  byBranch: (ReportTotals & { branchId: string; branchCode: string; branchName: string })[];
  total: ReportTotals;
  totalsAgree: boolean;
}

export interface Lottery {
  id: string;
  name: string;
  createdAt: string;
}

export interface Seller {
  id: string;
  username: string;
  displayName: string;
  active: boolean;
  branchId: string;
  branchCode: string;
  branchName: string;
}

export interface MyTickets {
  tickets: Ticket[];
  totals: { tickets: number; totalStake: Money; totalPrize: Money };
}

/** The error body: `{ error: { code, ...details } }`. */
export interface ApiErrorBody {
  code: ErrorCode;
  [detail: string]: unknown;
}
