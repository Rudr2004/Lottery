# Business rules and invariants

This is the readable spec. Every rule has an ID, and each rule maps to the tests that check it.
When a rule changes, this file changes in the same commit.

Rules marked **[SETTING]** are unconfirmed assumptions. They are typed config values read by
rules-core, so a different client answer changes config, not code. Each one also appears in
[OPEN_QUESTIONS.md](OPEN_QUESTIONS.md).

Status of each test mapping: ✅ implemented, ⏳ planned (phase number). Unqualified test file names
refer to `packages/rules-core/test/`.

**Mutation check (database, Phase 2 + fix):** 10 bugs injected into the migrations one at a time (NULL-prize CHECK gap, payment before results, real clock past cut-off ignored, stale sold_at, future sold_at, sale on a non-OPEN draw, an unwrapped nullable CHECK, limit CHECK off by RD$1, status moving backwards, correction after payment). Each was caught by the test written for it.

**Mutation check (Phase 1):** 10 deliberate bugs were injected into rules-core one at a time
(pair sum instead of max, position mix-ups, 2-of-3 switch ignored, sale at the exact cut-off,
limit off by RD$1, unsorted lock order, double payment, unpaid prize counted as paid…). The suite
failed for every one.

## Money

| ID | Rule | Tests |
|---|---|---|
| M-1 | All money is stored as integer centavos (`bigint`). Floating point is never used for money. | ✅ `Centavos = bigint` in `src/money.ts`; ✅ `settings-money.test.ts`; ✅ lint bans `parseFloat`/`toFixed` in rules-core; ✅ every money column is `bigint` and reads back as BigInt (C-4) |
| M-2 | Stakes are whole pesos, minimum RD$1. | ✅ `bets.test.ts` (INVALID_STAKE cases, RD$1 accepted) |
| M-3 | Every money column has `CHECK (amount >= 0)` (stakes and limits also whole pesos). | ✅ `apps/api/test/db/constraints.test.ts` (counters, ticket, line) |

## Bet types

| ID | Rule | Tests |
|---|---|---|
| B-1 | Single (quiniela): one number. | ✅ `bets.test.ts` |
| B-2 | Pair (palé): two **distinct** numbers, stored sorted ascending (27-45 ≡ 45-27). | ✅ `bets.test.ts`; ✅ `prizes.test.ts` (27-45 example) |
| B-3 | Triple (tripleta): three **distinct** numbers, stored sorted ascending. | ✅ `bets.test.ts` |
| B-4 | Number range is `numberMin`–`numberMax` **[SETTING]**, default **1–99** (two digits; set by the lead 2026-12-23, Q1). The sale screen accepts at most 3 numbers of 2 digits while typing. | ✅ `bets.test.ts` (edges 1 and 99, 0 and 100 refused, 0–99 and 1–100 settings); ✅ `prizes.test.ts` (result 100 refused); ✅ `prize.exhaustive.test.ts` (1–99 default, 0–99 and 1–100 variants); ✅ `apps/web/test/helpers.test.ts` (`limitNumbersInput`) |
| B-5 | One ticket can hold several bet lines (cap `maxLinesPerTicket` **[SETTING]**, Q10). | ✅ `bets.test.ts` |

## Results and prizes

| ID | Rule | Tests |
|---|---|---|
| P-1 | A draw has three results r1, r2, r3, each in the number range. | ✅ `prizes.test.ts` (validateResults) |
| P-2 | The same number may appear in more than one position: `allowRepeatedResults` **[SETTING]**, default true. | ✅ `prizes.test.ts` (validateResults); exhaustive tests cover every repeated triple |
| P-3 | Single on n: stake × Σ single payout for every position p where rp = n (`singleRepeatMode` **[SETTING]** = `each`, default). With `best`, only the highest such payout. | ✅ `prize.exhaustive.test.ts` (1, 50, 100; `best` mode; 0–99); ✅ `prizes.test.ts` examples + properties |
| P-4 | Pair {a, b}: wins if both appear among the results. Payout by position combination 1-2, 1-3 or 2-3. If several combinations match, pay the **single highest**, never the sum. | ✅ `prize.exhaustive.test.ts` (1-2, 1-99, 27-45, 98-99, 99-100 in the 1–100 variant, seed payouts); ✅ `prizes.test.ts` examples + properties |
| P-5 | Triple {a, b, c}: all three appear → stake × triple payout; exactly two appear → stake × 2-of-3 payout if the draw's 2-of-3 switch is on (its default for new draws is `triple2of3Enabled` **[SETTING]**, default true; see DECISIONS D6); otherwise 0. | ✅ `prize.exhaustive.test.ts` (1-2-3, 1-50-100, 98-99-100, switch off, 0–99); ✅ `prizes.test.ts` examples + properties |
| P-6 | Payouts are whole multipliers per peso (2-of-3 may be 0 only when switched off). | ✅ `bets.test.ts` (validatePayoutTable) |
| P-7 | Each ticket line stores a snapshot of the payouts in force when sold; prizes are always computed from that snapshot. | ✅ `prizes.test.ts` (payout snapshot); ✅ `apps/api/test/db/constraints.test.ts` (`ticket_line_snapshot`, `ticket_line_immutable`); ✅ `apps/api/test/api/results-payment.test.ts` (prizes from stored snapshots) |
| P-8 | Payouts are locked once a draw opens (`PAYOUTS_LOCKED`). | ✅ `lifecycle.test.ts` (canEditDrawConfig); ✅ `apps/api/test/db/constraints.test.ts` (`draw_config_locked`); ✅ `apps/api/test/api/draws.test.ts` (PUT after open → `PAYOUTS_LOCKED`) |
| P-9 | A losing line pays exactly 0. Draw total payout = Σ line prizes. | ✅ `prizes.test.ts` properties; ✅ exhaustive winner counts |
| P-10 | The ticket shows potential winnings: per position (single), per combination (pair), full and 2-of-3 (triple). | ✅ `prizes.test.ts` (potentialWinnings; prize ≤ max property); ✅ `apps/api/test/api/sale.test.ts` (potential per line in the ticket view); ✅ `apps/web/test/print-layout.test.ts` and `e2e/print.spec.ts` (potential winnings on the printed ticket) |

## Limits

| ID | Rule | Tests |
|---|---|---|
| L-1 | Limit key = (draw, bet type, sorted numbers). Canonical id like `PAIR:027-045`; its string order is the lock order. | ✅ `limits.test.ts` |
| L-2 | Each bet type has a default limit per key; the admin can override the limit for a specific key. | ✅ `limits.test.ts` (effectiveLimit); ✅ `apps/api/test/api/draws.test.ts` (overrides, defaults incl. Q7); ✅ `apps/api/test/api/sale.test.ts` (override applies) |
| L-3 | The limit applies to the amount **staked**, not the possible payout. | ✅ `limits.test.ts` |
| L-4 | Limits are shared across all sellers and branches. No per-seller limit. | ✅ `apps/api/test/api/sale.test.ts` (seller A RD$18 then seller B RD$5 rejected); ✅ `apps/api/test/api/concurrency.test.ts` (20 parallel sales by two sellers on one key → exactly 4) |
| L-5 | A draw total limit caps the sum of all stakes across bet types. | ✅ `limits.test.ts`; ✅ `apps/api/test/api/sale.test.ts` (`DRAW_LIMIT_EXCEEDED`), `apps/api/test/api/draws.test.ts` (raise/lower total); ✅ `apps/api/test/api/concurrency.test.ts` (50 rounds against a RD$50 draw total) |
| L-6 | If any line would exceed a limit, the whole ticket is rejected, with the amount still available for each failing line (`LIMIT_EXCEEDED`, `DRAW_LIMIT_EXCEEDED`). Lines on the same key are added together (Q9). | ✅ `limits.test.ts` (demo RD$18 + RD$5 → RD$2 available; property); ✅ `apps/api/test/api/sale.test.ts` (J2 through the API, same-key lines, pair order, nothing counted on rejection) |
| L-7 | A limit can be raised while the draw is open, never lowered below what is sold (`LIMIT_BELOW_CONSUMED`; also `CHECK (consumed <= limit_amount)`). Lowering to ≥ sold follows `allowLimitDecreaseWhileOpen` **[SETTING]** (Q6). | ✅ `limits.test.ts` (checkLimitChange); ✅ `apps/api/test/db/constraints.test.ts` (`limit_counter_within_limit`, `draw_total_within_limit`); ✅ `apps/api/test/api/draws.test.ts` (`LIMIT_BELOW_CONSUMED` with consumed; lower to exactly sold; CLOSED → `DRAW_NOT_OPEN`) |

## Draw lifecycle

| ID | Rule | Tests |
|---|---|---|
| D-1 | States `DRAFT → OPEN → CLOSED → RESULTS_ENTERED`, forward only. | ✅ `lifecycle.test.ts` (full state × event table) |
| D-2 | `open_at < cutoff_at ≤ draw_at`, in whole seconds (D12). | ✅ `lifecycle.test.ts` (validateSchedule); ✅ `apps/api/test/db/constraints.test.ts` (`draw_schedule_order`, `draw_times_whole_seconds`) |
| D-3 | A sale is accepted only if status is `OPEN` and `open_at ≤ now < cutoff_at`, where now is the **database** clock. A sale exactly at the cut-off is rejected (`DRAW_NOT_OPEN`, `CUTOFF_PASSED`). | ✅ `lifecycle.test.ts` (canSell boundaries + property); ✅ `apps/api/test/api/sale.test.ts` (cut-off passed while OPEN, DRAFT, not yet open, closed early); ✅ `apps/api/test/api/concurrency.test.ts` (sale within the cut-off second → `CUTOFF_PASSED`) |
| D-4 | The admin can close a draw early. Once sales have started (the opening time has passed), the cut-off cannot be extended; before then the times follow D-8. A draw whose cut-off has passed cannot be opened (Q15, approved). | ✅ `lifecycle.test.ts`; ✅ `apps/api/test/db/constraints.test.ts` (cut-off change after the opening time → `draw_schedule_locked`); ✅ `apps/api/test/api/draws.test.ts` (open, close early, forward only, open after cut-off → `CUTOFF_PASSED`) |
| D-5 | Results can be entered only after the draw is closed or the cut-off has passed (`RESULTS_NOT_ALLOWED_YET`). An OPEN draw past its cut-off moves through CLOSED (Q8). | ✅ `lifecycle.test.ts`; ✅ `apps/api/test/api/results-payment.test.ts` (`RESULTS_NOT_ALLOWED_YET`; OPEN past cut-off → CLOSED with `closed_at`) |
| D-6 | Results can be corrected only while no ticket in the draw is paid (`RESULTS_LOCKED_PAID`). A correction recalculates all prizes in the same transaction. | ✅ `lifecycle.test.ts` (CORRECT_RESULTS); ✅ `apps/api/test/db/constraints.test.ts` (`draw_results_locked_paid`); ✅ `apps/api/test/api/results-payment.test.ts` (correction recalculates; after payment `RESULTS_LOCKED_PAID`, nothing changes); ✅ `apps/api/test/api/concurrency.test.ts` (correction racing payments, 20 rounds) |
| D-7 | Times are stored in UTC and shown/entered in `America/Santo_Domingo` (UTC−4, no DST). | ✅ `apps/api/test/api/draws.test.ts` (−04:00 input = same instant, UTC output, list by local date, seed 08:00 local = 12:00Z); ✅ `apps/web/test/helpers.test.ts` (typed Santo Domingo time → `-04:00`, display, local date at midnight); ✅ `e2e/journeys.spec.ts` J1 |
| D-8 | An OPEN draw's times (open, cut-off, draw) can still be changed until its opening time arrives, since nothing can have been sold before then (D-3). The new times must satisfy D-2 and the new cut-off must be in the future (`CUTOFF_PASSED`). Moving the opening time to now or earlier starts sales at once. From the opening time on, and in CLOSED and RESULTS_ENTERED, the times are locked (`SCHEDULE_LOCKED`). In DRAFT any valid schedule is accepted. Lottery and payouts stay locked from opening (P-8). Approved by the lead on 2026-12-23 (DECISIONS D74). | ✅ `lifecycle.test.ts` (canEditSchedule: draft, before opening, exactly at open_at, closed; property: never after open_at); ✅ `apps/api/test/db/constraints.test.ts` (`draw_schedule_locked` backstop with the real clock: allowed before opening, refused after it, cut-off in the past refused, payouts still `draw_config_locked`); ✅ `apps/api/test/api/draws.test.ts` (`PUT /api/draws/:id/schedule`: move, open now then sell, `INVALID_SCHEDULE`, `CUTOFF_PASSED`, `SCHEDULE_LOCKED`, draft, not found); ✅ `e2e/sell-ux.spec.ts` (admin edits the opening time on screen, the draw goes on sale) |
| D-9 | Only a `DRAFT` draw can be deleted (`DRAW_NOT_DELETABLE` otherwise): a draft has never been on sale, so it has no tickets, results or payments. Deleting removes the draw and its counters (its total and any per-number limits set while it was a draft) in one transaction, with the draw row locked first (C-8). From opening on, a draw stays on record. Asked for by the user on 2026-12-29 (DECISIONS D85). | ✅ `lifecycle.test.ts` (canDeleteDraw: DRAFT only); ✅ `apps/api/test/db/constraints.test.ts` (`draw_delete_draft_only` backstop on the draw and its counters: refused for an opened draw, allowed for a draft); ✅ `apps/api/test/api/draws.test.ts` (`DELETE /api/draws/:id`: draft with a per-number limit deleted with its counters, gone from the list, NOT_FOUND after; opened before its opening time, on sale with a ticket, and closed are `DRAW_NOT_DELETABLE` and unchanged); ✅ `apps/api/test/api/permissions.test.ts` (admin only) |

## Payment

| ID | Rule | Tests |
|---|---|---|
| Y-1 | The admin, or a seller at any branch, can mark a winning ticket paid. | ✅ `apps/api/test/api/results-payment.test.ts`; ✅ `apps/api/test/api/permissions.test.ts` |
| Y-2 | Payable only if prize > 0, results entered, not already paid (`NOT_A_WINNER`, `ALREADY_PAID`, `RESULTS_NOT_ENTERED`). Paid at most once; payer and time recorded. Enforced by `UPDATE … WHERE paid_at IS NULL AND prize > 0`. | ✅ `payment.test.ts`; ✅ `apps/api/test/db/constraints.test.ts` (conditional UPDATE, `ticket_paid_only_winners`, `ticket_paid_immutable`); ✅ `apps/api/test/api/results-payment.test.ts` (twice → who/when, 6 parallel payers → exactly one, loser, before results, unknown code); ✅ `apps/api/test/api/concurrency.test.ts` (two payers per ticket racing a correction) |

## Users, roles, language, report

| ID | Rule | Tests |
|---|---|---|
| U-1 | Admin manages lotteries, draws, payouts, limits, branches, sellers; enters results; views reports. | ✅ `apps/api/test/api/permissions.test.ts` (every route × anonymous/admin/seller; matrix compared with the registered routes) |
| U-2 | A seller belongs to one branch and always sells as themself for their own branch. | ✅ `apps/api/test/db/constraints.test.ts` (`app_user_seller_has_branch`, `ticket_seller_branch`); ✅ `apps/api/test/api/sale.test.ts` (seller/branch from the session; extra body fields refused) |
| U-3 | Deactivated sellers cannot log in or sell (`SELLER_INACTIVE`). | ✅ `apps/api/test/api/auth.test.ts`; ✅ `apps/api/test/api/draws.test.ts` (existing session ends) |
| U-4 | Username + password (argon2), session in an httpOnly cookie (`AUTH_INVALID`, `FORBIDDEN`). Passwords ≥ 8 characters; at most 5 failed logins per minute per username + IP (`AUTH_RATE_LIMITED`); at most 10 unknown ticket codes per minute per session, lookup and pay together (`RATE_LIMITED`; existing codes not limited) (Q17, Q19); behind a proxy the limits use the client IP only with `TRUST_PROXY=1`. | ✅ `apps/api/test/api/rate-limits.test.ts` (50 real lookups allowed, 11th unknown code refused); ✅ `apps/api/test/api/trust-proxy.test.ts`; ✅ `apps/api/test/api/auth.test.ts` (generic error, httpOnly cookie, logout, language saved); ✅ `apps/api/test/api/permissions.test.ts` |
| T-1 | Spanish (default) and English; no hard-coded UI text; every string in `es.json` and `en.json`. | Typed `t()` keys (compile-time) ✅; ✅ `apps/web/test/errors.test.ts` (every API error code renders as a sentence in es and en, no code, no `{{`); ✅ `e2e/journeys.spec.ts` (journeys driven in Spanish and English; language saved per user) |
| T-3 | Every rule message the API returns appears on screen in the user's language, never as a code; a refusal already on screen follows a language switch. The limit refusal marks each failing line "Disponible: RD$2" / "Available: RD$2". | ✅ `apps/web/test/errors.test.ts`; ✅ `e2e/journeys.spec.ts` J2 + J7 (switch to English with the refusal on screen) |
| T-4 | The web app shows money from the API's centavo strings with BigInt only (never through `Number`); typed amounts are whole pesos ≥ RD$1. | ✅ `apps/web/test/money.test.ts` (exact past 2^53; round-trip property); ✅ money lint rule on `apps/web/src` |
| T-2 | The printed ticket uses the selected language. Changing language never changes stored data. | ✅ `e2e/journeys.spec.ts` J7 (switch mid-journey; the ticket and report amounts read afterwards are unchanged); ✅ `apps/web/test/print-layout.test.ts` and `e2e/print.spec.ts` (potential winnings on the printed ticket) |
| R-1 | Report per draw: sales, prizes, prizes paid, net, by seller and by branch; all totals agree. | ✅ `report.test.ts`; ✅ `apps/api/test/api/results-payment.test.ts` (two branches, three sellers); ✅ `e2e/journeys.spec.ts` J6 (by seller and by branch on screen, totals agree) |

## Ticket printing (Phase 6)

| ID | Rule | Tests |
|---|---|---|
| PR-1 | The ticket prints from the browser on 80 mm paper (`@page { size: 80mm auto; margin: 0 }`, plus a measured `80mm × height` page set when printing, D50); only the ticket prints. | ✅ `e2e/print.spec.ts` (print view: app hidden, ticket shown; PDF is one page, 80 mm wide) |
| PR-2 | The ticket shows the business name, branch, seller, lottery, draw date and time, sale date and time (Santo Domingo), each line (bet type, numbers, amount, potential prize), the total and the code in large type, with a Code 128 barcode of the code generated locally. | ✅ `apps/web/test/print-layout.test.ts`; ✅ `apps/web/test/code128.test.ts` (an independent decoder, ZXing, reads every code back); ✅ `e2e/print.spec.ts` (the barcode as Chrome rendered it scans as the code) |
| PR-3 | It prints in the language of the seller at the sale (stored on the ticket), whoever prints it; money via the same BigInt formatter. | ✅ `apps/api/test/api/print.test.ts` (language kept after the seller switches); ✅ `apps/api/test/db/constraints.test.ts` (`ticket_language`, immutable); ✅ `e2e/print.spec.ts` (Spanish admin reprints an English ticket in English) |
| PR-4 | The first print is the original (unmarked); every later print is a copy marked COPIA / COPY with the reprint time. Every print is recorded (who, when) and admins see the list. Only the ticket's seller or an admin may print. | ✅ `apps/api/test/api/print.test.ts` (original then copies; 10 simultaneous → 1 original; another seller `FORBIDDEN`; history admin-only); ✅ `apps/api/test/db/constraints.test.ts` (`ticket_print_one_original`, `ticket_print_by_seller_or_admin`, `ticket_print_after_sale`, `ticket_print_copy_after_original`, no update/delete); ✅ `e2e/print.spec.ts` |
| PR-5 | After a sale the print dialog opens by itself; cancelling it never cancels the sale. | ✅ `e2e/print.spec.ts` (dialog opened once; the ticket exists after "cancel"; a reload does not print again) |
| PR-6 | Lookup and pay accept a scanned code (a scanner types the code and Enter). | ✅ `e2e/print.spec.ts` (lookup, and two scans in a row on Pay); ✅ `apps/api/test/api/print.test.ts` (lower-case, dashed forms) |

## Invariants (must hold at all times)

| ID | Invariant | Tests |
|---|---|---|
| I-1 | For every limit key, consumed ≤ limit; draw total consumed ≤ draw limit, under any concurrency. | ✅ `limits.test.ts` (accepted ⇔ all counters fit, property); ✅ `apps/api/test/db/constraints.test.ts` (CHECKs); ✅ `apps/api/test/api/concurrency.test.ts` (20 × RD$5 on a RD$20 key → 4 sold, consumed 2000 = Σ tickets; 50 rounds of overlapping keys in opposite orders, no deadlocks per `pg_stat_database`; invariant checker after every round) |
| I-2 | No ticket has a creation time at or after its draw's `cutoff_at`. | ✅ `apps/api/test/db/constraints.test.ts` (`ticket_sold_in_window` trigger: at cut-off, after, before open, draw not OPEN); ✅ `apps/api/test/api/concurrency.test.ts` (sale racing an early close: never sold after `closed_at`; sale waiting on a lock past the cut-off → `CUTOFF_PASSED`) |
| I-3 | A ticket is fully written or not at all; a retried sale with the same idempotency key creates exactly one ticket. | ✅ `apps/api/test/db/constraints.test.ts` (`ticket_idempotency_key_unique`); ✅ `apps/api/test/api/sale.test.ts` (sequential and 8 parallel retries → one ticket; rejected ticket leaves no counter change); ✅ `apps/api/test/api/concurrency.test.ts` (invariant checker: every ticket's lines 0..n-1 and total = Σ lines after every race) |
| I-4 | Prize ≥ 0; a losing line pays 0; draw payout = Σ line prizes. | ✅ `prize.exhaustive.test.ts` (18 × 1,000,000 triples vs reference); ✅ `prizes.test.ts` properties |
| I-5 | A ticket is paid at most once, and only if prize > 0. | ✅ `payment.test.ts` (rule); ✅ `apps/api/test/db/constraints.test.ts` (conditional UPDATE, CHECK, immutability trigger); ✅ `apps/api/test/api/concurrency.test.ts` (concurrent payers; paid prize always = prize under the final results) |
| I-6 | Draw status never moves backwards. | ✅ `lifecycle.test.ts` (two properties); ✅ `apps/api/test/db/constraints.test.ts` (`draw_status_forward_only`) |
| I-7 | Seller totals = branch totals = draw total, for sales and prizes. | ✅ `report.test.ts` (property); ✅ `apps/api/test/api/results-payment.test.ts` (`totalsAgree`); ✅ `e2e/journeys.spec.ts` J6; invariant checker after the journeys |
| I-8 | `es.json` and `en.json` have exactly the same keys (and the same `{{placeholders}}`). | ✅ `apps/web/test/i18n.test.ts`; ✅ `apps/web/test/i18n-errors.test.ts`; ✅ `pnpm i18n:check` in CI |

## Concurrency and storage (client additions, Phase 2 review)

| ID | Rule | Tests |
|---|---|---|
| C-1 | **Clock inside the sale transaction.** `now()` is the transaction start time. After taking its locks, the sale reads `clock_timestamp()`, passes that value to `canSell`, and stores the same value as `ticket.sold_at`. The insert trigger (migration 0002) also rejects the ticket if the real clock has reached the cut-off, or if `sold_at` is in the future or more than 5 s old. | ✅ `apps/api/test/db/constraints.test.ts`: sold_at just before the cut-off but insert after it → `ticket_sold_in_window`; stale (59 min, 6 s) and future sold_at → `ticket_sold_at_current`; ✅ sale code reads `clock_timestamp()` after its locks (`src/services/sale.ts`); ✅ `apps/api/test/api/sale.test.ts` (sold_at = DB clock); ✅ `apps/api/test/api/concurrency.test.ts`: the sale is shown waiting on the draw-total lock before the cut-off, the lock is released after it, the API answers `CUTOFF_PASSED` and nothing is counted; a sale that waits 6 s on a lock and finishes before the cut-off succeeds with `sold_at` after the wait (would fail if the clock were read before the locks: the trigger refuses `sold_at` more than 5 s old) |
| C-2 | **Correction vs payment.** Correction takes the draw row `FOR UPDATE`; payment takes it `FOR SHARE`, then runs the conditional `UPDATE` on the ticket. A payment can never land between the correction's "nothing paid" check and the prize recalculation. The payment trigger (0002) takes the draw `FOR SHARE` and requires `RESULTS_ENTERED`. | ✅ DB backstop: `draw_results_locked_paid`, `ticket_paid_immutable`, `ticket_paid_after_results` (`apps/api/test/db/constraints.test.ts`); ✅ code (`src/services/results.ts`, `src/services/payment.ts`); ✅ `apps/api/test/api/concurrency.test.ts`: correction racing 10 payments, 20 rounds (both orders): either the correction succeeds or it is `RESULTS_LOCKED_PAID`; every paid ticket's stored prize = the prize under the final results |
| C-3 | **Close vs sale; limit changes.** A sale takes the draw row `FOR SHARE`; closing takes it `FOR UPDATE`. A limit change locks its counter row `FOR UPDATE`. `CHECK (consumed <= limit_amount)` still applies. | ✅ CHECKs (`apps/api/test/db/constraints.test.ts`); ✅ code (`src/services/draws.ts`, `src/services/limits.ts`); ✅ `apps/api/test/api/concurrency.test.ts`: early close racing 10 sales, 20 rounds: each sale is sold before `closed_at` or refused `DRAW_NOT_OPEN` |
| C-4 | **bigint handling.** int8 (and integer `numeric` from SUM) comes back from `pg` as JS `BigInt`, never `Number` or `string`. JSON carries money as strings of centavos; the web app formats them. Money never passes through `Number`. | ✅ `apps/api/test/db/bigint.test.ts` (all 27 bigint columns, SUM/COUNT, > 2^53); ✅ lint rule + `tools/test/money-lint.test.ts`; ✅ every API test response is checked by `assertMoneyAsStrings` (`apps/api/test/api/harness.ts`); money input is strings too (`sale.test.ts`: a JSON-number stake → `INVALID_REQUEST`) |
| C-5 | **Prizes stored at results entry.** Entering or correcting results computes `ticketPrize` for every ticket in the same transaction and stores it on `ticket.prize` (and `ticket_line.prize`). Payment checks the stored prize with `UPDATE … WHERE paid_at IS NULL AND prize > 0`. | ✅ columns + `ticket_paid_only_winners` + conditional UPDATE (`apps/api/test/db/constraints.test.ts`); ✅ `apps/api/test/api/results-payment.test.ts` (line and ticket prizes stored by PUT results; preview stores nothing) |
| C-7 | **NULL-explicit rules.** A CHECK that evaluates to NULL passes, so every CHECK over a nullable column is `coalesce(<expr>, false)`, and the guard triggers test `NOT FOUND` / `IS DISTINCT FROM` explicitly. A ticket with a NULL prize can never be paid. | ✅ `apps/api/test/db/null-safety.test.ts` (catalog scan of every CHECK); ✅ `apps/api/test/db/constraints.test.ts` (NULL prize → `ticket_paid_only_winners`) |
| C-8 | **Lock order.** Every transaction that touches a draw's tickets or counters locks the draw row first (sale and payment `FOR SHARE`; close and correction `FOR UPDATE`), then the draw-total counter, then key counters in key order, then tickets. The guard triggers lock the draw `FOR SHARE`, which the API already holds, so they cannot deadlock. | ✅ code: every service takes the draw row first (`lockDraw`); ✅ `apps/api/test/api/concurrency.test.ts`: overlapping keys in opposite orders + mixed bet types, 50 rounds, PostgreSQL deadlock count unchanged |
| C-6 | **Error-code coverage.** Every code in rules-core's `ERROR_CODES` has `errors.<CODE>` in both es.json and en.json. | ✅ `apps/web/test/i18n-errors.test.ts` |

## Invariant checker

`checkInvariants` (`apps/api/src/services/invariants.ts`, also `pnpm db:check`) re-reads every
table in one read-only snapshot and verifies invariants 1–7 directly from the stored rows:
counters = stakes actually sold and ≤ limits (1); every ticket sold in its window and before
`closed_at` (2); tickets whole, one per idempotency key (3); stored prizes = rules-core prizes from
the snapshots and the final results (4); payments only on winners, after results (5); status
consistent with the recorded transitions, no tickets on a DRAFT draw (6); seller = branch = draw
totals = raw sums, in rules-core's report and the API's report, each ticket under its seller's
branch (7). Invariant 6 is about history; the `draw_status_forward_only` guard enforces it, and the
checker verifies what history must leave behind. It runs after every concurrency test, and
`apps/api/test/api/invariants.test.ts` plants a violation of each invariant to prove it is caught.

Planted bugs in the API, run against `concurrency.test.ts` (Phase 4): draw read without `FOR SHARE`
in the sale; clock read before the locks; results entry locking the draw `FOR SHARE`; payment without
the draw lock (caught as a lock-order deadlock); close locking the draw `FOR SHARE`; both counter
locks removed from the sale — all caught. Removing only the key-counter lock or only the
draw-total lock is not caught, by design: each sale locks the draw-total counter `FOR UPDATE`,
which already serializes the sales of a draw, and the key locks alone serialize sales on the same
key.

## Architectural guards

| ID | Guard | Tests |
|---|---|---|
| G-1 | rules-core has zero runtime dependencies. | ✅ `purity.test.ts` |
| G-2 | rules-core has no I/O, clock or randomness. | ✅ ESLint restrictions on `packages/rules-core/src`; ✅ tsconfig without Node/DOM types |
| G-3 | The API never re-implements a rule; it calls rules-core. | Code review: validateTicket, limitKeys, checkLimits, checkLimitChange, canSell, nextDrawState, canEditDrawConfig, validateResults, linePrize, potentialWinnings, canPay, buildDrawReport are the only places those decisions are made |
