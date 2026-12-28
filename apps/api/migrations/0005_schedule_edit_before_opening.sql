-- 0005_schedule_edit_before_opening.sql: rule D-8 (approved by the lead, 2026-12-23).
--
-- An opened draw's times (open_at, cutoff_at, draw_at) may still change until its opening time
-- arrives: before then nothing can have been sold (D-3), so no ticket shows the old times. The
-- new cut-off must still be in the future. Once the opening time has passed, and in CLOSED and
-- RESULTS_ENTERED, the schedule stays locked as before. The lottery and the payouts stay locked
-- from opening (P-8). The API checks this first (rules-core canEditSchedule); this trigger is the
-- second line of defence, using the real clock.

CREATE OR REPLACE FUNCTION draw_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status < OLD.status THEN
    RAISE EXCEPTION 'draw status cannot move backwards (% -> %)', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'draw_status_forward_only';
  END IF;

  IF OLD.status <> 'DRAFT' AND (
       NEW.lottery_id,
       NEW.single_first, NEW.single_second, NEW.single_third,
       NEW.pair_first_second, NEW.pair_first_third, NEW.pair_second_third,
       NEW.triple_all, NEW.triple_two_of_three, NEW.triple_two_of_three_enabled
     ) IS DISTINCT FROM (
       OLD.lottery_id,
       OLD.single_first, OLD.single_second, OLD.single_third,
       OLD.pair_first_second, OLD.pair_first_third, OLD.pair_second_third,
       OLD.triple_all, OLD.triple_two_of_three, OLD.triple_two_of_three_enabled
     ) THEN
    RAISE EXCEPTION 'draw lottery and payouts are locked once the draw is open'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'draw_config_locked';
  END IF;

  IF OLD.status <> 'DRAFT'
     AND (NEW.open_at, NEW.cutoff_at, NEW.draw_at) IS DISTINCT FROM (OLD.open_at, OLD.cutoff_at, OLD.draw_at)
     AND NOT (
       OLD.status = 'OPEN' AND NEW.status = 'OPEN'
       AND clock_timestamp() < OLD.open_at
       AND NEW.cutoff_at > clock_timestamp()
       AND NOT EXISTS (SELECT 1 FROM ticket WHERE draw_id = OLD.id)
     ) THEN
    RAISE EXCEPTION 'draw times are locked once sales have started'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'draw_schedule_locked';
  END IF;

  IF OLD.status = 'RESULTS_ENTERED'
     AND (NEW.result_1, NEW.result_2, NEW.result_3) IS DISTINCT FROM (OLD.result_1, OLD.result_2, OLD.result_3)
     AND EXISTS (SELECT 1 FROM ticket WHERE draw_id = NEW.id AND paid_at IS NOT NULL) THEN
    RAISE EXCEPTION 'results cannot be corrected after a ticket in the draw has been paid'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'draw_results_locked_paid';
  END IF;

  RETURN NEW;
END
$$;
