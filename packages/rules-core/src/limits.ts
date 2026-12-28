import type { BetLine, BetType } from './bets';
import type { DrawStatus } from './lifecycle';
import { isPositiveWholePesos, maxCentavos, type Centavos } from './money';
import { err, ok, type Result } from './result';
import type { RulesSettings } from './settings';

/**
 * A limit key within one draw: bet type + sorted numbers. (The draw is implicit: every function
 * here works on one draw.) Limits apply to the amount staked, shared by all sellers and branches.
 */
export interface LimitKey {
  readonly betType: BetType;
  readonly numbers: readonly number[];
  /**
   * Canonical id, e.g. "PAIR:027-045". Numbers are zero-padded to 3 digits so that plain string
   * order equals numeric order. This id defines the lock order (see `compareLimitKeyIds`).
   */
  readonly id: string;
}

/** Builds the canonical key for a validated (sorted) bet. */
export function limitKey(betType: BetType, numbers: readonly number[]): LimitKey {
  const digits = numbers.map((n) => String(n).padStart(3, '0')).join('-');
  return { betType, numbers: [...numbers], id: `${betType}:${digits}` };
}

/**
 * Total order over key ids. The API locks counter rows in this order, so two sellers whose tickets
 * share keys always lock them in the same sequence and cannot deadlock.
 */
export function compareLimitKeyIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The stake a ticket puts on one key, and the lines that contribute to it. */
export interface LimitDemand {
  readonly key: LimitKey;
  readonly amount: Centavos;
  readonly lineIndexes: readonly number[];
}

/**
 * Groups a ticket's lines by limit key (the same bet twice on one ticket adds up, see Q9) and
 * returns the demands sorted in lock order.
 */
export function limitKeys(lines: readonly BetLine[]): readonly LimitDemand[] {
  const byId = new Map<string, { key: LimitKey; amount: Centavos; lineIndexes: number[] }>();
  lines.forEach((line, lineIndex) => {
    const key = limitKey(line.betType, line.numbers);
    const existing = byId.get(key.id);
    if (existing) {
      existing.amount += line.stake;
      existing.lineIndexes.push(lineIndex);
    } else {
      byId.set(key.id, { key, amount: line.stake, lineIndexes: [lineIndex] });
    }
  });
  return [...byId.values()].sort((x, y) => compareLimitKeyIds(x.key.id, y.key.id));
}

/** The limit for a key: the admin's override if there is one, else the bet type's default. */
export function effectiveLimit(betType: BetType, defaults: Readonly<Record<BetType, Centavos>>, override?: Centavos): Centavos {
  return override ?? defaults[betType];
}

export interface CounterState {
  readonly limit: Centavos;
  readonly consumed: Centavos;
}

/** Amount still available on a counter (never negative). */
export function available(counter: CounterState): Centavos {
  return maxCentavos(0n, counter.limit - counter.consumed);
}

export interface LimitCheckInput {
  readonly demands: readonly LimitDemand[];
  /** Current state of every key in `demands`, by key id. */
  readonly keyCounters: ReadonlyMap<string, CounterState>;
  readonly drawCounter: CounterState;
}

export interface LineLimitFailure {
  readonly lineIndex: number;
  readonly keyId: string;
  /** What is still available on the key, before this ticket. */
  readonly available: Centavos;
}

export interface LimitRejection {
  /** LIMIT_EXCEEDED: one entry per failing line. */
  readonly lineFailures: readonly LineLimitFailure[];
  /** DRAW_LIMIT_EXCEEDED: the amount still available on the draw total, or null if it is not exceeded. */
  readonly drawFailure: { readonly available: Centavos } | null;
}

/**
 * Is the sale allowed? Accepts only if, for every key, consumed + demand ≤ limit, and for the
 * draw, consumed + ticket total ≤ draw limit. Otherwise rejects the whole ticket, reporting every
 * failing line with the amount still available on its key.
 */
export function checkLimits(input: LimitCheckInput): Result<void, LimitRejection> {
  const lineFailures: LineLimitFailure[] = [];
  let ticketTotal = 0n;

  for (const demand of input.demands) {
    ticketTotal += demand.amount;
    const counter = input.keyCounters.get(demand.key.id);
    if (!counter) throw new Error(`checkLimits: no counter state for key ${demand.key.id}`);
    if (counter.consumed + demand.amount > counter.limit) {
      for (const lineIndex of demand.lineIndexes) {
        lineFailures.push({ lineIndex, keyId: demand.key.id, available: available(counter) });
      }
    }
  }

  const drawExceeded = input.drawCounter.consumed + ticketTotal > input.drawCounter.limit;
  if (lineFailures.length === 0 && !drawExceeded) return ok(undefined);

  lineFailures.sort((a, b) => a.lineIndex - b.lineIndex);
  return err({ lineFailures, drawFailure: drawExceeded ? { available: available(input.drawCounter) } : null });
}

export interface LimitChange {
  readonly drawStatus: DrawStatus;
  readonly currentLimit: Centavos;
  readonly proposedLimit: Centavos;
  readonly consumed: Centavos;
}

export type LimitChangeError = 'INVALID_LIMIT' | 'LIMIT_BELOW_CONSUMED' | 'LIMIT_DECREASE_NOT_ALLOWED' | 'DRAW_NOT_OPEN';

/**
 * May a key limit, a bet-type default or the draw total limit be changed? A limit is a positive
 * whole number of pesos; it can be raised while the draw is open but never set below what is sold.
 */
export function checkLimitChange(change: LimitChange, settings: RulesSettings): Result<void, LimitChangeError> {
  if (change.drawStatus === 'CLOSED' || change.drawStatus === 'RESULTS_ENTERED') return err('DRAW_NOT_OPEN');
  if (!isPositiveWholePesos(change.proposedLimit)) return err('INVALID_LIMIT');
  if (change.proposedLimit < change.consumed) return err('LIMIT_BELOW_CONSUMED');
  if (change.drawStatus === 'OPEN' && change.proposedLimit < change.currentLimit && !settings.allowLimitDecreaseWhileOpen) {
    return err('LIMIT_DECREASE_NOT_ALLOWED');
  }
  return ok(undefined);
}
