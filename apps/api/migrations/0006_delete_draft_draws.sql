-- 0006_delete_draft_draws.sql: rule D-9 (asked for by the user, 2026-12-29).
--
-- An admin may delete a draw while it is still DRAFT: it has never been on sale, so it has no
-- tickets, results or payments. From opening on, a draw stays on record. The API checks this first
-- (rules-core canDeleteDraw) and deletes the draw's counters and the draw in one transaction; these
-- triggers are the second line of defence. Tickets keep their own guard (ticket_no_delete) and the
-- foreign key from ticket to draw.

CREATE FUNCTION draw_delete_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'only a DRAFT draw can be deleted (status %)', OLD.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'draw_delete_draft_only';
  END IF;
  RETURN OLD;
END
$$;

CREATE TRIGGER draw_delete_draft_only BEFORE DELETE ON draw FOR EACH ROW EXECUTE FUNCTION draw_delete_guard();

-- A draw's counters (its total and per-number limits) may be deleted only with a DRAFT draw, so a
-- direct delete can never wipe the record of what an opened draw sold.
CREATE FUNCTION draw_counter_delete_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM draw WHERE id = OLD.draw_id AND status <> 'DRAFT') THEN
    RAISE EXCEPTION 'counters of a draw that has been opened cannot be deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'draw_delete_draft_only';
  END IF;
  RETURN OLD;
END
$$;

CREATE TRIGGER draw_total_counter_delete_draft_only BEFORE DELETE ON draw_total_counter FOR EACH ROW EXECUTE FUNCTION draw_counter_delete_guard();
CREATE TRIGGER limit_counter_delete_draft_only BEFORE DELETE ON limit_counter FOR EACH ROW EXECUTE FUNCTION draw_counter_delete_guard();
