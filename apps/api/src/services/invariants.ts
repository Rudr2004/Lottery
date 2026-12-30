import { buildDrawReport, limitKey, linePrize, sumRows, ticketPrize, type RulesSettings } from '@lottery/rules-core';
import type { Kysely } from 'kysely';
import { resultsFromDraw, soldLineFromRow } from '../db/mappers';
import type { Database } from '../db/schema';
import { drawReport } from './report';

/**
 * Re-reads the whole database and checks the brief's invariants 1–7 directly on the stored data.
 * Used after every concurrency test (Phase 4) and after the demo script (Phase 7, `pnpm db:check`).
 * Read-only: inside its own REPEATABLE READ snapshot, or the caller's transaction if given one.
 *
 * It recomputes from first principles (rules-core for keys and prizes, plain sums for the rest) and
 * never trusts a stored total it is checking. Each violation names the invariant and the rows.
 *
 * Invariant 6 (status never moves backwards) is a property of history; the database guard
 * `draw_status_forward_only` enforces it on every change. From a snapshot this checker verifies
 * what history must have left behind: status consistent with the recorded timestamps and data.
 */
export interface InvariantViolation {
  readonly invariant: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  readonly message: string;
}

export interface InvariantReport {
  readonly ok: boolean;
  readonly violations: readonly InvariantViolation[];
  readonly counts: { readonly draws: number; readonly tickets: number; readonly lines: number; readonly counters: number };
}

const STATUS_RANK = { DRAFT: 0, OPEN: 1, CLOSED: 2, RESULTS_ENTERED: 3 } as const;

export async function checkInvariants(db: Kysely<Database>, settings: RulesSettings): Promise<InvariantReport> {
  // One consistent snapshot of every table involved (or the caller's transaction, if it has one).
  if (db.isTransaction) return check(db, settings);
  return db
    .transaction()
    .setIsolationLevel('repeatable read')
    .setAccessMode('read only')
    .execute((trx) => check(trx, settings));
}

async function check(trx: Kysely<Database>, settings: RulesSettings): Promise<InvariantReport> {
  const draws = await trx.selectFrom('draw').selectAll().execute();
  const totals = await trx.selectFrom('draw_total_counter').selectAll().execute();
  const counters = await trx.selectFrom('limit_counter').selectAll().execute();
  const tickets = await trx.selectFrom('ticket').selectAll().execute();
  const lines = await trx.selectFrom('ticket_line').selectAll().orderBy('ticket_id').orderBy('line_index').execute();

  const violations: InvariantViolation[] = [];
  const fail = (invariant: InvariantViolation['invariant'], message: string) => violations.push({ invariant, message });

  const drawById = new Map(draws.map((d) => [d.id, d]));
  const linesByTicket = new Map<string, typeof lines>();
  for (const line of lines) {
    const list = linesByTicket.get(line.ticket_id) ?? [];
    list.push(line);
    linesByTicket.set(line.ticket_id, list);
  }
  const ticketsByDraw = new Map<string, typeof tickets>();
  for (const t of tickets) {
    const list = ticketsByDraw.get(t.draw_id) ?? [];
    list.push(t);
    ticketsByDraw.set(t.draw_id, list);
  }

  // ---- Invariant 1: consumed ≤ limit, and consumed = what the tickets actually staked. --------
  // A cancelled ticket (C-10) gave its stake back: only standing tickets count against limits.
  const stakedByKey = new Map<string, bigint>(); // `${drawId}|${keyId}`
  for (const t of tickets) {
    if (t.cancelled_at) {
      for (const line of linesByTicket.get(t.id) ?? []) {
        const keyId = limitKey(line.bet_type, line.numbers).id;
        if (keyId !== line.limit_key_id) fail(1, `ticket ${t.code} line ${line.line_index}: stored key ${line.limit_key_id}, rules-core key ${keyId}`);
      }
      continue;
    }
    for (const line of linesByTicket.get(t.id) ?? []) {
      const keyId = limitKey(line.bet_type, line.numbers).id;
      if (keyId !== line.limit_key_id) fail(1, `ticket ${t.code} line ${line.line_index}: stored key ${line.limit_key_id}, rules-core key ${keyId}`);
      const k = `${t.draw_id}|${keyId}`;
      stakedByKey.set(k, (stakedByKey.get(k) ?? 0n) + line.stake);
    }
  }
  const counterKeys = new Set<string>();
  for (const c of counters) {
    const k = `${c.draw_id}|${c.key_id}`;
    counterKeys.add(k);
    if (c.consumed > c.limit_amount) fail(1, `counter ${k}: consumed ${c.consumed} > limit ${c.limit_amount}`);
    if (c.consumed < 0n) fail(1, `counter ${k}: consumed ${c.consumed} < 0`);
    const staked = stakedByKey.get(k) ?? 0n;
    if (c.consumed !== staked) fail(1, `counter ${k}: consumed ${c.consumed} but tickets staked ${staked}`);
  }
  for (const [k, staked] of stakedByKey) {
    if (!counterKeys.has(k)) fail(1, `key ${k}: tickets staked ${staked} but there is no counter`);
  }
  const totalByDraw = new Map(totals.map((t) => [t.draw_id, t]));
  for (const d of draws) {
    const total = totalByDraw.get(d.id);
    if (!total) {
      fail(1, `draw ${d.id}: no draw total counter`);
      continue;
    }
    const staked = (ticketsByDraw.get(d.id) ?? []).reduce((sum, t) => sum + (t.cancelled_at ? 0n : t.total_stake), 0n);
    if (total.consumed > total.limit_amount) fail(1, `draw ${d.id}: total consumed ${total.consumed} > limit ${total.limit_amount}`);
    if (total.consumed !== staked) fail(1, `draw ${d.id}: total consumed ${total.consumed} but tickets staked ${staked}`);
  }

  // ---- Invariant 2: every ticket sold inside its draw's window (and before an early close). ---
  for (const t of tickets) {
    const d = drawById.get(t.draw_id);
    if (!d) {
      fail(2, `ticket ${t.code}: draw ${t.draw_id} missing`);
      continue;
    }
    if (t.sold_at >= d.cutoff_at) fail(2, `ticket ${t.code}: sold_at ${t.sold_at.toISOString()} ≥ cutoff ${d.cutoff_at.toISOString()}`);
    if (t.sold_at < d.open_at) fail(2, `ticket ${t.code}: sold_at ${t.sold_at.toISOString()} < open_at ${d.open_at.toISOString()}`);
    if (d.closed_at !== null && t.sold_at >= d.closed_at) fail(2, `ticket ${t.code}: sold_at ${t.sold_at.toISOString()} ≥ closed_at ${d.closed_at.toISOString()}`);
    if (t.cancelled_at !== null && (t.cancelled_at < t.sold_at || t.cancelled_at >= d.cutoff_at)) fail(2, `ticket ${t.code}: cancelled at ${t.cancelled_at.toISOString()} outside its draw's sales window`);
  }

  // ---- Invariant 3: tickets are whole (lines 0..n-1, total = Σ stakes), one per idempotency key.
  const keys = new Map<string, string>();
  for (const t of tickets) {
    const own = linesByTicket.get(t.id) ?? [];
    if (own.length === 0) fail(3, `ticket ${t.code}: no lines`);
    own.forEach((line, i) => {
      if (line.line_index !== i) fail(3, `ticket ${t.code}: line indexes not 0..n-1 (found ${line.line_index} at position ${i})`);
    });
    const sum = own.reduce((acc, l) => acc + l.stake, 0n);
    if (sum !== t.total_stake) fail(3, `ticket ${t.code}: total_stake ${t.total_stake} ≠ Σ line stakes ${sum}`);
    const other = keys.get(t.idempotency_key);
    if (other) fail(3, `tickets ${other} and ${t.code} share idempotency key ${t.idempotency_key}`);
    keys.set(t.idempotency_key, t.code);
  }
  for (const ticketId of linesByTicket.keys()) {
    if (!tickets.some((t) => t.id === ticketId)) fail(3, `lines for missing ticket ${ticketId}`);
  }

  // ---- Invariant 4: stored prizes = rules-core prizes from the snapshots and the final results.
  for (const t of tickets) {
    const d = drawById.get(t.draw_id);
    if (!d) continue;
    const own = linesByTicket.get(t.id) ?? [];
    const results = resultsFromDraw(d);
    if (d.status !== 'RESULTS_ENTERED' || results === null) {
      if (t.prize !== null) fail(4, `ticket ${t.code}: prize ${t.prize} stored before results`);
      for (const l of own) if (l.prize !== null) fail(4, `ticket ${t.code} line ${l.line_index}: prize ${l.prize} stored before results`);
      continue;
    }
    const sold = own.map((l) => soldLineFromRow(l));
    const cancelled = t.cancelled_at !== null; // a cancelled ticket wins nothing (C-10)
    own.forEach((l, i) => {
      const expected = cancelled ? 0n : linePrize(sold[i]!, results, settings);
      if (l.prize !== expected) fail(4, `ticket ${t.code} line ${l.line_index}: stored prize ${String(l.prize)} ≠ ${expected} for results ${results.join('-')}`);
    });
    const expected = cancelled ? 0n : ticketPrize(sold, results, settings);
    if (t.prize !== expected) fail(4, `ticket ${t.code}: stored prize ${String(t.prize)} ≠ ${expected} for results ${results.join('-')}`);
    if (t.prize !== null && t.prize < 0n) fail(4, `ticket ${t.code}: negative prize ${t.prize}`);
  }

  // ---- Invariant 5: paid only if prize > 0, after results, with payer and time recorded. ------
  for (const t of tickets) {
    if (t.paid_at === null && t.paid_by === null) continue;
    const d = drawById.get(t.draw_id);
    if (t.paid_at === null || t.paid_by === null) fail(5, `ticket ${t.code}: incomplete payment record`);
    if (t.prize === null || t.prize <= 0n) fail(5, `ticket ${t.code}: paid with prize ${String(t.prize)}`);
    if (d?.status !== 'RESULTS_ENTERED') fail(5, `ticket ${t.code}: paid while draw is ${d?.status ?? 'missing'}`);
    if (t.paid_at !== null && d?.results_entered_at && t.paid_at < d.results_entered_at) {
      fail(5, `ticket ${t.code}: paid at ${t.paid_at.toISOString()} before results at ${d.results_entered_at.toISOString()}`);
    }
  }

  // ---- Invariant 6: status consistent with what each transition records. ----------------------
  for (const d of draws) {
    const rank = STATUS_RANK[d.status];
    const hasResults = resultsFromDraw(d) !== null;
    if (hasResults !== (d.status === 'RESULTS_ENTERED')) fail(6, `draw ${d.id}: status ${d.status} but results ${hasResults ? 'present' : 'absent'}`);
    if ((d.results_entered_at !== null) !== (d.status === 'RESULTS_ENTERED')) fail(6, `draw ${d.id}: status ${d.status} with results_entered_at ${String(d.results_entered_at)}`);
    if (d.closed_at !== null && rank < STATUS_RANK.CLOSED) fail(6, `draw ${d.id}: closed_at set but status ${d.status}`);
    if (d.opened_at !== null && rank < STATUS_RANK.OPEN) fail(6, `draw ${d.id}: opened_at set but status ${d.status}`);
    if (d.opened_at && d.closed_at && d.closed_at < d.opened_at) fail(6, `draw ${d.id}: closed before it opened`);
    if (d.closed_at && d.results_entered_at && d.results_entered_at < d.closed_at) fail(6, `draw ${d.id}: results before close`);
    if (d.status === 'DRAFT' && (ticketsByDraw.get(d.id)?.length ?? 0) > 0) fail(6, `draw ${d.id}: DRAFT with tickets`);
  }

  // ---- Invariant 7: seller totals = branch totals = draw total = the raw sums, in rules-core's
  // report and in the report the API serves (A8); every ticket counted under its seller's branch.
  const sellerBranch = new Map((await trx.selectFrom('app_user').select(['id', 'branch_id']).execute()).map((u) => [u.id, u.branch_id]));
  for (const t of tickets) {
    if (sellerBranch.get(t.seller_id) !== t.branch_id) fail(7, `ticket ${t.code}: branch ${t.branch_id} is not seller ${t.seller_id}'s branch`);
  }
  const show = (v: unknown) => JSON.stringify(v, (_k, x: unknown) => (typeof x === 'bigint' ? x.toString() : x));
  for (const d of draws) {
    const own = (ticketsByDraw.get(d.id) ?? []).filter((t) => t.cancelled_at === null);
    const sales = own.reduce((s, t) => s + t.total_stake, 0n);
    const prizes = own.reduce((s, t) => s + (t.prize ?? 0n), 0n);
    const raw = { tickets: own.length, sales, prizes, prizesPaid: own.reduce((s, t) => s + (t.paid_at ? (t.prize ?? 0n) : 0n), 0n), net: sales - prizes };
    const same = (r: typeof raw) => r.tickets === raw.tickets && r.sales === raw.sales && r.prizes === raw.prizes && r.prizesPaid === raw.prizesPaid && r.net === raw.net;

    const report = buildDrawReport(own.map((t) => ({ sellerId: t.seller_id, branchId: t.branch_id, sales: t.total_stake, prize: t.prize ?? 0n, paid: t.paid_at !== null })));
    const served = await drawReport(trx, d.id);
    for (const [name, totals] of [
      ['by seller', sumRows(report.bySeller)],
      ['by branch', sumRows(report.byBranch)],
      ['draw total', report.total],
      ['API report by seller', sumRows(served.bySeller)],
      ['API report by branch', sumRows(served.byBranch)],
      ['API report total', served.total],
    ] as const) {
      if (!same(totals)) fail(7, `draw ${d.id}: ${name} ${show(totals)} ≠ raw sums ${show(raw)}`);
    }
    if (!served.totalsAgree) fail(7, `draw ${d.id}: API report says totalsAgree = false`);
  }

  return { ok: violations.length === 0, violations, counts: { draws: draws.length, tickets: tickets.length, lines: lines.length, counters: counters.length } };
}
