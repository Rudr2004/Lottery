-- 0008_cancel_commission_groups.sql: full-product features asked for by the client (2026-12-30).
--
-- 1. Managers: a seller may belong to a manager (app_user.manager_id → a MANAGER user).
-- 2. Commission: each seller's rate in basis points (1000 = 10 %). The amount is computed at the sale
--    and stored on the ticket (ticket.commission), so a later change of rate never rewrites history.
-- 3. Several lotteries on one ticket: one sale on several draws creates one ticket per draw, all with
--    the same group_id, printed together. Each ticket keeps its own code, limits, prize and payment.
-- 4. Cancellation: a ticket can be cancelled before its draw stops selling, never once paid. The API
--    decides who may cancel and when (the seller within 10 minutes, their manager or an admin until
--    the cut-off); the database refuses a cancellation after the cut-off, a paid or a cancelled one,
--    and keeps the cancellation record unchangeable. A cancelled ticket never wins.

-- ---- Managers and commission ------------------------------------------------------------------
ALTER TABLE app_user ADD COLUMN commission_bp integer NOT NULL DEFAULT 0;
ALTER TABLE app_user ADD CONSTRAINT app_user_commission_range CHECK (coalesce(commission_bp BETWEEN 0 AND 10000, false));
ALTER TABLE app_user ADD COLUMN manager_id uuid REFERENCES app_user (id);
ALTER TABLE app_user ADD CONSTRAINT app_user_manager_only_sellers CHECK (coalesce(manager_id IS NULL OR role = 'SELLER', false));

CREATE FUNCTION app_user_manager_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.manager_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM app_user WHERE id = NEW.manager_id AND role = 'MANAGER') THEN
    RAISE EXCEPTION 'a seller''s manager must be a MANAGER user'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'app_user_manager_is_manager';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER app_user_manager_guard BEFORE INSERT OR UPDATE OF manager_id ON app_user FOR EACH ROW EXECUTE FUNCTION app_user_manager_guard();
CREATE INDEX app_user_manager_idx ON app_user (manager_id) WHERE manager_id IS NOT NULL;

-- ---- Ticket: commission, group, cancellation --------------------------------------------------
ALTER TABLE ticket ADD COLUMN commission bigint NOT NULL DEFAULT 0;
ALTER TABLE ticket ADD CONSTRAINT ticket_commission_range CHECK (coalesce(commission >= 0 AND commission <= total_stake, false));
ALTER TABLE ticket ADD COLUMN group_id uuid;
CREATE INDEX ticket_group_idx ON ticket (group_id) WHERE group_id IS NOT NULL;

ALTER TABLE ticket ADD COLUMN cancelled_at timestamptz;
ALTER TABLE ticket ADD COLUMN cancelled_by uuid REFERENCES app_user (id);
ALTER TABLE ticket ADD COLUMN cancel_reason text;
ALTER TABLE ticket ADD CONSTRAINT ticket_cancel_complete CHECK (coalesce((cancelled_at IS NULL) = (cancelled_by IS NULL), false));
ALTER TABLE ticket ADD CONSTRAINT ticket_cancel_reason CHECK (coalesce(cancel_reason IS NULL OR (cancelled_at IS NOT NULL AND length(cancel_reason) <= 200), false));
ALTER TABLE ticket ADD CONSTRAINT ticket_cancelled_not_paid CHECK (coalesce(cancelled_at IS NULL OR paid_at IS NULL, false));
ALTER TABLE ticket ADD CONSTRAINT ticket_cancelled_no_prize CHECK (coalesce(cancelled_at IS NULL OR coalesce(prize, 0) = 0, false));

CREATE OR REPLACE FUNCTION ticket_update_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  d record;
BEGIN
  IF (NEW.id, NEW.code, NEW.draw_id, NEW.seller_id, NEW.branch_id, NEW.idempotency_key, NEW.total_stake, NEW.sold_at, NEW.language, NEW.commission, NEW.group_id)
     IS DISTINCT FROM (OLD.id, OLD.code, OLD.draw_id, OLD.seller_id, OLD.branch_id, OLD.idempotency_key, OLD.total_stake, OLD.sold_at, OLD.language, OLD.commission, OLD.group_id) THEN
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
    SELECT status INTO d FROM draw WHERE id = NEW.draw_id FOR SHARE;
    IF NOT FOUND OR d.status IS DISTINCT FROM 'RESULTS_ENTERED' THEN
      RAISE EXCEPTION 'a ticket can be paid only after the draw''s results are entered'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_paid_after_results';
    END IF;
  END IF;

  -- A cancellation is final: once recorded it never changes or goes away.
  IF OLD.cancelled_at IS NOT NULL
     AND (NEW.cancelled_at, NEW.cancelled_by, NEW.cancel_reason) IS DISTINCT FROM (OLD.cancelled_at, OLD.cancelled_by, OLD.cancel_reason) THEN
    RAISE EXCEPTION 'a cancelled ticket cannot change its cancellation'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_cancel_immutable';
  END IF;

  -- Cancelling: only while the draw is still selling (OPEN, before its cut-off and any early close).
  IF OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NOT NULL THEN
    SELECT status, cutoff_at, closed_at INTO d FROM draw WHERE id = NEW.draw_id FOR SHARE;
    IF NOT FOUND OR d.status IS DISTINCT FROM 'OPEN' OR NEW.cancelled_at >= d.cutoff_at OR d.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a ticket can be cancelled only while its draw is selling'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_cancel_while_selling';
    END IF;
  END IF;

  RETURN NEW;
END
$$;
