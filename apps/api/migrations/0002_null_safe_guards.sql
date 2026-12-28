-- 0002_null_safe_guards.sql: close two gaps in the database safety net found in review.
--
-- 1. A CHECK that evaluates to NULL ("unknown") passes. `CHECK (paid_at IS NULL OR prize > 0)`
--    accepted a payment when prize was NULL. Every CHECK that references a nullable column is now
--    written as coalesce(<expr>, false), so it can never be unknown. A schema test enforces this.
-- 2. The sale-window guard trusted the sold_at supplied by the API. It now also checks the real
--    clock (clock_timestamp()) and requires sold_at to be current.
--
-- Lock order: both guards take the draw row FOR SHARE. The API takes the draw row first in every
-- transaction (sale: FOR SHARE; payment: FOR SHARE; close/correction: FOR UPDATE), so the locks
-- taken here are already held and can never cause a deadlock.

-- ---------------------------------------------------------------------------------------------
-- CHECK constraints over nullable columns: explicit about NULL
-- ---------------------------------------------------------------------------------------------

ALTER TABLE ticket
  DROP CONSTRAINT ticket_paid_only_winners,
  ADD CONSTRAINT ticket_paid_only_winners CHECK (coalesce(paid_at IS NULL OR coalesce(prize, 0) > 0, false)),
  DROP CONSTRAINT ticket_prize_non_negative,
  ADD CONSTRAINT ticket_prize_non_negative CHECK (coalesce(prize IS NULL OR prize >= 0, false)),
  DROP CONSTRAINT ticket_payment_complete,
  ADD CONSTRAINT ticket_payment_complete CHECK (coalesce((paid_at IS NULL) = (paid_by IS NULL), false));

ALTER TABLE ticket_line
  DROP CONSTRAINT ticket_line_prize_non_negative,
  ADD CONSTRAINT ticket_line_prize_non_negative CHECK (coalesce(prize IS NULL OR prize >= 0, false)),
  DROP CONSTRAINT ticket_line_snapshot,
  ADD CONSTRAINT ticket_line_snapshot CHECK (coalesce(
    CASE bet_type
      WHEN 'SINGLE' THEN
        num_nonnulls(single_first, single_second, single_third) = 3
        AND single_first > 0 AND single_second > 0 AND single_third > 0
        AND num_nonnulls(pair_first_second, pair_first_third, pair_second_third, triple_all, triple_two_of_three, triple_two_of_three_enabled) = 0
      WHEN 'PAIR' THEN
        num_nonnulls(pair_first_second, pair_first_third, pair_second_third) = 3
        AND pair_first_second > 0 AND pair_first_third > 0 AND pair_second_third > 0
        AND num_nonnulls(single_first, single_second, single_third, triple_all, triple_two_of_three, triple_two_of_three_enabled) = 0
      WHEN 'TRIPLE' THEN
        num_nonnulls(triple_all, triple_two_of_three, triple_two_of_three_enabled) = 3
        AND triple_all > 0 AND triple_two_of_three >= 0 AND (NOT triple_two_of_three_enabled OR triple_two_of_three > 0)
        AND num_nonnulls(single_first, single_second, single_third, pair_first_second, pair_first_third, pair_second_third) = 0
    END, false));

ALTER TABLE draw
  DROP CONSTRAINT draw_results_complete,
  ADD CONSTRAINT draw_results_complete CHECK (coalesce(num_nulls(result_1, result_2, result_3) IN (0, 3), false)),
  DROP CONSTRAINT draw_results_non_negative,
  ADD CONSTRAINT draw_results_non_negative CHECK (coalesce(
    (result_1 IS NULL OR result_1 >= 0) AND (result_2 IS NULL OR result_2 >= 0) AND (result_3 IS NULL OR result_3 >= 0), false)),
  DROP CONSTRAINT draw_results_iff_entered,
  ADD CONSTRAINT draw_results_iff_entered CHECK (coalesce((status = 'RESULTS_ENTERED') = (result_1 IS NOT NULL), false));

ALTER TABLE app_user
  DROP CONSTRAINT app_user_seller_has_branch,
  ADD CONSTRAINT app_user_seller_has_branch CHECK (coalesce((role = 'SELLER') = (branch_id IS NOT NULL), false));

-- ---------------------------------------------------------------------------------------------
-- Ticket insert: sale window by the real clock; sold_at must be current
-- ---------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION ticket_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  d draw%ROWTYPE;
  u app_user%ROWTYPE;
  clock timestamptz := clock_timestamp();
BEGIN
  -- FOR SHARE: an early close (FOR UPDATE) in progress finishes first, or waits for this sale.
  SELECT * INTO d FROM draw WHERE id = NEW.draw_id FOR SHARE;
  IF NOT FOUND
     OR d.status IS DISTINCT FROM 'OPEN'
     OR NEW.sold_at IS NULL
     OR NEW.sold_at < d.open_at
     OR NEW.sold_at >= d.cutoff_at
     OR clock >= d.cutoff_at THEN
    RAISE EXCEPTION 'ticket sold outside the draw''s sale window'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_sold_in_window';
  END IF;

  -- sold_at is the clock_timestamp() the sale read after taking its locks: never in the future,
  -- and only moments old by the time the row is inserted.
  IF NEW.sold_at > clock OR NEW.sold_at < clock - interval '5 seconds' THEN
    RAISE EXCEPTION 'ticket sold_at (%) is not the current time (%)', NEW.sold_at, clock
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_sold_at_current';
  END IF;

  SELECT * INTO u FROM app_user WHERE id = NEW.seller_id;
  IF NOT FOUND
     OR u.role IS DISTINCT FROM 'SELLER'
     OR u.active IS DISTINCT FROM true
     OR u.branch_id IS DISTINCT FROM NEW.branch_id THEN
    RAISE EXCEPTION 'ticket seller must be an active seller of the ticket''s branch'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_seller_branch';
  END IF;

  IF NEW.prize IS NOT NULL OR NEW.paid_at IS NOT NULL OR NEW.paid_by IS NOT NULL THEN
    RAISE EXCEPTION 'a new ticket has no prize and is not paid'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_new_unpaid';
  END IF;
  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------------------------
-- Ticket update: payment only after results are entered
-- ---------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION ticket_update_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  draw_status_now draw_status;
BEGIN
  IF (NEW.id, NEW.code, NEW.draw_id, NEW.seller_id, NEW.branch_id, NEW.idempotency_key, NEW.total_stake, NEW.sold_at)
     IS DISTINCT FROM (OLD.id, OLD.code, OLD.draw_id, OLD.seller_id, OLD.branch_id, OLD.idempotency_key, OLD.total_stake, OLD.sold_at) THEN
    RAISE EXCEPTION 'ticket sale data is immutable'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_sale_immutable';
  END IF;

  IF OLD.paid_at IS NOT NULL
     AND (NEW.prize, NEW.paid_at, NEW.paid_by) IS DISTINCT FROM (OLD.prize, OLD.paid_at, OLD.paid_by) THEN
    RAISE EXCEPTION 'a paid ticket cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_paid_immutable';
  END IF;

  IF OLD.paid_at IS NULL AND NEW.paid_at IS NOT NULL THEN
    -- FOR SHARE: a results correction (FOR UPDATE on the draw) cannot interleave with this payment.
    SELECT status INTO draw_status_now FROM draw WHERE id = NEW.draw_id FOR SHARE;
    IF NOT FOUND OR draw_status_now IS DISTINCT FROM 'RESULTS_ENTERED' THEN
      RAISE EXCEPTION 'a ticket can be paid only after the draw''s results are entered'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_paid_after_results';
    END IF;
  END IF;

  RETURN NEW;
END
$$;
