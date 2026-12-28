-- 0004_ticket_prints.sql: Phase 6, 80 mm ticket printing.
--
-- 1. ticket.language: the language the ticket is printed in. It is the selling seller's language
--    at the moment of the sale, stored with the ticket so that every copy prints in the same
--    language as the original, even if the seller later switches language. Part of the
--    immutable sale data.
-- 2. ticket_print: one row per print. The first print is the original (is_copy = false); every
--    later print is a copy, marked COPIA / COPY on paper with its time. Rows are never changed or
--    deleted, so admins always see who printed what and when.

ALTER TABLE ticket ADD COLUMN language text NOT NULL DEFAULT 'es';
ALTER TABLE ticket ADD CONSTRAINT ticket_language CHECK (language IN ('es', 'en'));
-- Existing rows got 'es'; from now on every sale must say which language it prints in.
ALTER TABLE ticket ALTER COLUMN language DROP DEFAULT;

CREATE OR REPLACE FUNCTION ticket_update_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  draw_status_now draw_status;
BEGIN
  IF (NEW.id, NEW.code, NEW.draw_id, NEW.seller_id, NEW.branch_id, NEW.idempotency_key, NEW.total_stake, NEW.sold_at, NEW.language)
     IS DISTINCT FROM (OLD.id, OLD.code, OLD.draw_id, OLD.seller_id, OLD.branch_id, OLD.idempotency_key, OLD.total_stake, OLD.sold_at, OLD.language) THEN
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

CREATE TABLE ticket_print (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id  uuid NOT NULL REFERENCES ticket (id),
  printed_by uuid NOT NULL REFERENCES app_user (id),
  printed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  is_copy    boolean NOT NULL
);

-- Only the first print is unmarked: at most one original per ticket. Two simultaneous first
-- prints cannot both be originals; the loser becomes a copy (the API retries as a copy).
CREATE UNIQUE INDEX ticket_print_one_original ON ticket_print (ticket_id) WHERE NOT is_copy;
CREATE INDEX ticket_print_ticket_idx ON ticket_print (ticket_id, printed_at);

-- Who may print, checked by the database too: the ticket's own seller or an admin, never before
-- the sale. A copy requires an original to exist.
CREATE FUNCTION ticket_print_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  t_seller uuid;
  t_sold_at timestamptz;
  printer_role user_role;
BEGIN
  SELECT seller_id, sold_at INTO t_seller, t_sold_at FROM ticket WHERE id = NEW.ticket_id;
  SELECT role INTO printer_role FROM app_user WHERE id = NEW.printed_by;
  IF NOT coalesce(printer_role = 'ADMIN' OR NEW.printed_by = t_seller, false) THEN
    RAISE EXCEPTION 'only the ticket''s seller or an admin can print it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_print_by_seller_or_admin';
  END IF;
  IF NOT coalesce(NEW.printed_at >= t_sold_at, false) THEN
    RAISE EXCEPTION 'a ticket cannot be printed before it is sold'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_print_after_sale';
  END IF;
  IF NEW.is_copy AND NOT EXISTS (SELECT 1 FROM ticket_print WHERE ticket_id = NEW.ticket_id AND NOT is_copy) THEN
    RAISE EXCEPTION 'a copy needs an original print'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_print_copy_after_original';
  END IF;
  RETURN NEW;
END
$$;

CREATE FUNCTION forbid_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows cannot be changed', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_no_update';
END
$$;

CREATE TRIGGER ticket_print_insert_guard BEFORE INSERT ON ticket_print FOR EACH ROW EXECUTE FUNCTION ticket_print_insert_guard();
CREATE TRIGGER ticket_print_no_update BEFORE UPDATE ON ticket_print FOR EACH ROW EXECUTE FUNCTION forbid_update();
CREATE TRIGGER ticket_print_no_delete BEFORE DELETE ON ticket_print FOR EACH ROW EXECUTE FUNCTION forbid_delete();
