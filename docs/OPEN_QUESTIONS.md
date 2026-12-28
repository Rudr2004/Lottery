# Open questions for the client

Each question names the behaviour the POC uses until the client answers. Where possible that
behaviour is a typed **[SETTING]** in rules-core, so a different answer changes config, not code.

## From the brief: unconfirmed settings

| # | Question | POC default |
|---|---|---|
| Q1 | ~~Number range: 1–100 or 00–99?~~ **Resolved 2026-12-23 by the lead:** 1–99, two digits (D78). Note: if real draws include 00, the setting becomes 0–99. | 1–99 |
| Q2 | Can the same number appear in more than one result position? (`allowRepeatedResults`) | Yes |
| Q3 | Single bet on a number that appears in several positions: pay each position, or only the best? (`singleRepeatMode`) | `each` (sum) |
| Q4 | Does a triple with exactly two numbers among the results pay a 2-of-3 prize? (`triple2of3Enabled`) | Yes (default of the per-draw switch, see Q16) |

## Found while planning: behaviour not covered by the brief

| # | Question | POC default (safest reading) |
|---|---|---|
| Q5 | How are numbers displayed: zero-padded to two digits ("01", "07", "100")? | Two digits minimum: "01" … "99", "100" |
| Q6 | While a draw is open, can the admin **lower** a limit, as long as it stays at or above what is already sold? The brief only says "raise". | Allowed (it only reduces exposure); going below sold is rejected with `LIMIT_BELOW_CONSUMED` |
| Q7 | If the admin changes a bet type's **default** limit, or the draw total limit, while the draw is open, does it apply to keys that already have sales? | Yes, to every key without an override; rejected if any affected key would go below what is sold |
| Q8 | Entering results when the status is still `OPEN` but the cut-off has passed: the draw moves `OPEN → CLOSED → RESULTS_ENTERED` in one transaction. OK? | Yes (status still only moves forward) |
| Q9 | Can one ticket contain the same bet twice (same type and numbers)? | Allowed; the stakes are added together for the limit check |
| Q10 | Is there a maximum number of lines per ticket, or a maximum stake per line apart from the limits? | No business maximum; a technical cap of 100 lines per ticket to bound request size |
| Q11 | Ticket ID format: sellers type it at the payment screen. | A short code that is easy to type (for example 10 characters, no ambiguous letters), plus an internal UUID |
| Q12 | When an admin deactivates a seller who is logged in, does the change take effect at once? | Yes: checked on every request |
| Q13 | Triple 2-of-3 when results repeat. Example: triple {1, 2, 3}, results (1, 1, 2). Two distinct numbers of the triple appear, so it pays 2-of-3. Correct? | Yes: count distinct triple numbers present |
| Q14 | Can a draw's times cross midnight (for example cut-off 23:50, draw 00:10 next day)? | Allowed: times are full date-times, not times of day |
| Q15 | ~~Can a draw be opened after its cut-off has passed?~~ **Resolved 2026-12-22:** no, refused with `CUTOFF_PASSED` (approved). | — |
| Q16 | ~~Is the 2-of-3 prize switched per draw or globally?~~ **Resolved 2026-12-22:** per draw; the global setting is the default for new draws (D6 approved). | — |
| Q17 | ~~Password rules?~~ **Resolved 2026-12-22:** minimum length 8, no forced change at first login; login rate limit 5 failed attempts per minute per username + IP (`AUTH_RATE_LIMITED`); ticket lookup by code rate-limited at 30 per minute per session. `demo1234` only for local development; the demo server gets a unique random password per account. | — |
| Q18 | ~~Can a seller see other sellers' tickets?~~ **Resolved 2026-12-22:** keep the current behaviour: "My sales" shows only the seller's own tickets; any seller can look up a ticket by code. | — |
| Q19 | ~~Should pay share the ticket-code limit?~~ **Resolved 2026-12-23:** only codes that do not exist count, 10 per minute per session (lookup and pay), then `RATE_LIMITED`; existing codes are not limited (D36: during a lock-out every code is refused, so the answer never reveals which codes exist). | — |
| Q20 | If the seller cancels the print dialog that opens after a sale, should the next print still be the unmarked original? Browsers cannot tell whether paper came out. | The print is counted when the dialog opens, so the next one is a COPIA (never two unmarked tickets). An admin can see in the print list that only the copy left the shop (D49). |
| Q21 | The business name printed on tickets. | `BUSINESS_NAME`, default "Banca Demo" (D52). |
