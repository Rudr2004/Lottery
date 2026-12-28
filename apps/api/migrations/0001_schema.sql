-- 0001_schema.sql: core schema for the lottery POC.
--
-- PostgreSQL enforces the money rules a second time, so a bug in application code cannot oversell
-- a limit, pay a ticket twice, or move a draw backwards. Every constraint is named so the API and
-- the tests can recognise it. Money is always bigint centavos.

CREATE TYPE draw_status AS ENUM ('DRAFT', 'OPEN', 'CLOSED', 'RESULTS_ENTERED'); -- declaration order = lifecycle order
CREATE TYPE bet_type AS ENUM ('SINGLE', 'PAIR', 'TRIPLE');
CREATE TYPE user_role AS ENUM ('ADMIN', 'SELLER');

-- Bet numbers: right count for the bet type, no NULLs, strictly ascending (so distinct), not negative.
-- The playable range (1–100 or 0–99) is a rules-core setting and is checked there, not here.
CREATE FUNCTION bet_numbers_valid(t bet_type, n smallint[]) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT array_ndims(n) = 1
     AND array_lower(n, 1) = 1
     AND array_position(n, NULL) IS NULL
     AND cardinality(n) = CASE t WHEN 'SINGLE' THEN 1 WHEN 'PAIR' THEN 2 WHEN 'TRIPLE' THEN 3 END
     AND n[1] >= 0
     AND NOT EXISTS (SELECT 1 FROM generate_series(2, cardinality(n)) AS i WHERE n[i - 1] >= n[i])
$$;

-- ---------------------------------------------------------------------------------------------
-- Organisation
-- ---------------------------------------------------------------------------------------------

CREATE TABLE lottery (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lottery_name_not_blank CHECK (btrim(name) <> ''),
  CONSTRAINT lottery_name_unique UNIQUE (name)
);

CREATE TABLE branch (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code       text NOT NULL,
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT branch_code_not_blank CHECK (btrim(code) <> ''),
  CONSTRAINT branch_name_not_blank CHECK (btrim(name) <> ''),
  CONSTRAINT branch_code_unique UNIQUE (code)
);

CREATE TABLE app_user (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username      text NOT NULL,
  password_hash text NOT NULL,
  display_name  text NOT NULL,
  role          user_role NOT NULL,
  branch_id     uuid REFERENCES branch (id),
  active        boolean NOT NULL DEFAULT true,
  language      text NOT NULL DEFAULT 'es',
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_user_username_format CHECK (username ~ '^[a-z0-9._-]{3,40}$'),
  CONSTRAINT app_user_username_unique UNIQUE (username),
  CONSTRAINT app_user_display_name_not_blank CHECK (btrim(display_name) <> ''),
  -- A seller belongs to exactly one branch; an admin to none.
  CONSTRAINT app_user_seller_has_branch CHECK ((role = 'SELLER') = (branch_id IS NOT NULL)),
  CONSTRAINT app_user_language CHECK (language IN ('es', 'en'))
);

-- ---------------------------------------------------------------------------------------------
-- Draws
-- ---------------------------------------------------------------------------------------------

CREATE TABLE draw (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lottery_id                  uuid NOT NULL REFERENCES lottery (id),
  status                      draw_status NOT NULL DEFAULT 'DRAFT',
  open_at                     timestamptz NOT NULL,
  cutoff_at                   timestamptz NOT NULL,
  draw_at                     timestamptz NOT NULL,
  -- Payouts: whole multipliers per peso. Locked once the draw leaves DRAFT.
  single_first                bigint NOT NULL,
  single_second               bigint NOT NULL,
  single_third                bigint NOT NULL,
  pair_first_second           bigint NOT NULL,
  pair_first_third            bigint NOT NULL,
  pair_second_third           bigint NOT NULL,
  triple_all                  bigint NOT NULL,
  triple_two_of_three         bigint NOT NULL,
  triple_two_of_three_enabled boolean NOT NULL,
  -- Default limit per key, by bet type, in centavos. May change while OPEN (Q7).
  default_limit_single        bigint NOT NULL,
  default_limit_pair          bigint NOT NULL,
  default_limit_triple        bigint NOT NULL,
  -- Results: all three or none; present exactly when status = RESULTS_ENTERED.
  result_1                    smallint,
  result_2                    smallint,
  result_3                    smallint,
  opened_at                   timestamptz,
  closed_at                   timestamptz,
  results_entered_at          timestamptz,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT draw_schedule_order CHECK (open_at < cutoff_at AND cutoff_at <= draw_at),
  -- Whole seconds, so the API's millisecond view of a time is exact (see DECISIONS D11).
  CONSTRAINT draw_times_whole_seconds CHECK (
    date_trunc('second', open_at) = open_at AND date_trunc('second', cutoff_at) = cutoff_at AND date_trunc('second', draw_at) = draw_at
  ),
  CONSTRAINT draw_payouts_positive CHECK (
    single_first > 0 AND single_second > 0 AND single_third > 0
    AND pair_first_second > 0 AND pair_first_third > 0 AND pair_second_third > 0
    AND triple_all > 0
  ),
  CONSTRAINT draw_two_of_three CHECK (triple_two_of_three >= 0 AND (NOT triple_two_of_three_enabled OR triple_two_of_three > 0)),
  CONSTRAINT draw_default_limits_whole_pesos CHECK (
    default_limit_single > 0 AND default_limit_single % 100 = 0
    AND default_limit_pair > 0 AND default_limit_pair % 100 = 0
    AND default_limit_triple > 0 AND default_limit_triple % 100 = 0
  ),
  CONSTRAINT draw_results_complete CHECK (num_nulls(result_1, result_2, result_3) IN (0, 3)),
  CONSTRAINT draw_results_non_negative CHECK (result_1 >= 0 AND result_2 >= 0 AND result_3 >= 0),
  CONSTRAINT draw_results_iff_entered CHECK ((status = 'RESULTS_ENTERED') = (result_1 IS NOT NULL))
);

CREATE INDEX draw_lottery_open_at_idx ON draw (lottery_id, open_at);
CREATE INDEX draw_open_at_idx ON draw (open_at);

-- Second line of defence for the draw lifecycle (rules-core nextDrawState is the first).
CREATE FUNCTION draw_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status < OLD.status THEN
    RAISE EXCEPTION 'draw status cannot move backwards (% -> %)', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'draw_status_forward_only';
  END IF;

  IF OLD.status <> 'DRAFT' AND (
       NEW.lottery_id, NEW.open_at, NEW.cutoff_at, NEW.draw_at,
       NEW.single_first, NEW.single_second, NEW.single_third,
       NEW.pair_first_second, NEW.pair_first_third, NEW.pair_second_third,
       NEW.triple_all, NEW.triple_two_of_three, NEW.triple_two_of_three_enabled
     ) IS DISTINCT FROM (
       OLD.lottery_id, OLD.open_at, OLD.cutoff_at, OLD.draw_at,
       OLD.single_first, OLD.single_second, OLD.single_third,
       OLD.pair_first_second, OLD.pair_first_third, OLD.pair_second_third,
       OLD.triple_all, OLD.triple_two_of_three, OLD.triple_two_of_three_enabled
     ) THEN
    RAISE EXCEPTION 'draw schedule and payouts are locked once the draw is open'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'draw_config_locked';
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

-- ---------------------------------------------------------------------------------------------
-- Limit counters (shared by all sellers and branches)
-- ---------------------------------------------------------------------------------------------

-- Draw total: one row per draw, created with the draw. Locked FOR UPDATE by every sale, first.
CREATE TABLE draw_total_counter (
  draw_id      uuid PRIMARY KEY REFERENCES draw (id),
  limit_amount bigint NOT NULL,
  consumed     bigint NOT NULL DEFAULT 0,
  CONSTRAINT draw_total_limit_whole_pesos CHECK (limit_amount > 0 AND limit_amount % 100 = 0),
  CONSTRAINT draw_total_consumed_non_negative CHECK (consumed >= 0),
  CONSTRAINT draw_total_within_limit CHECK (consumed <= limit_amount)
);

-- One row per limit key. Created on first sale (INSERT … ON CONFLICT DO NOTHING) with the bet
-- type's default limit, or by the admin as an override. key_id is rules-core's limitKey id; sales
-- lock these rows in key_id order.
CREATE TABLE limit_counter (
  draw_id      uuid NOT NULL REFERENCES draw (id),
  key_id       text NOT NULL,
  bet_type     bet_type NOT NULL,
  numbers      smallint[] NOT NULL,
  limit_amount bigint NOT NULL,
  consumed     bigint NOT NULL DEFAULT 0,
  is_override  boolean NOT NULL DEFAULT false,
  PRIMARY KEY (draw_id, key_id),
  CONSTRAINT limit_counter_numbers CHECK (bet_numbers_valid(bet_type, numbers)),
  CONSTRAINT limit_counter_limit_whole_pesos CHECK (limit_amount > 0 AND limit_amount % 100 = 0),
  CONSTRAINT limit_counter_consumed_non_negative CHECK (consumed >= 0),
  -- Invariant 1. Also makes it impossible to lower a limit below what is sold.
  CONSTRAINT limit_counter_within_limit CHECK (consumed <= limit_amount)
);

-- ---------------------------------------------------------------------------------------------
-- Tickets
-- ---------------------------------------------------------------------------------------------

CREATE TABLE ticket (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Short code that sellers type at the payment screen (Q11): Crockford base32, 10 characters.
  code            text NOT NULL,
  draw_id         uuid NOT NULL REFERENCES draw (id),
  seller_id       uuid NOT NULL REFERENCES app_user (id),
  branch_id       uuid NOT NULL REFERENCES branch (id),
  idempotency_key uuid NOT NULL,
  total_stake     bigint NOT NULL,
  -- clock_timestamp() read after the sale took its locks; the same value canSell checked.
  sold_at         timestamptz NOT NULL,
  -- NULL until results are entered; then the stored sum of line prizes.
  prize           bigint,
  paid_at         timestamptz,
  paid_by         uuid REFERENCES app_user (id),
  CONSTRAINT ticket_code_format CHECK (code ~ '^[0-9A-HJKMNP-TV-Z]{10}$'),
  CONSTRAINT ticket_code_unique UNIQUE (code),
  CONSTRAINT ticket_idempotency_key_unique UNIQUE (idempotency_key),
  CONSTRAINT ticket_total_stake_whole_pesos CHECK (total_stake >= 100 AND total_stake % 100 = 0),
  CONSTRAINT ticket_prize_non_negative CHECK (prize >= 0),
  CONSTRAINT ticket_payment_complete CHECK ((paid_at IS NULL) = (paid_by IS NULL)),
  -- Invariant 5: only a winning ticket can be paid.
  CONSTRAINT ticket_paid_only_winners CHECK (paid_at IS NULL OR prize > 0)
);

CREATE INDEX ticket_draw_seller_idx ON ticket (draw_id, seller_id);
CREATE INDEX ticket_draw_paid_idx ON ticket (draw_id) WHERE paid_at IS NOT NULL;

CREATE TABLE ticket_line (
  ticket_id                   uuid NOT NULL REFERENCES ticket (id),
  line_index                  smallint NOT NULL, -- 0-based, as rules-core's lineIndex
  bet_type                    bet_type NOT NULL,
  numbers                     smallint[] NOT NULL,
  limit_key_id                text NOT NULL,
  stake                       bigint NOT NULL,
  -- Snapshot of the payouts in force when sold; only the columns for this bet type are set.
  single_first                bigint,
  single_second               bigint,
  single_third                bigint,
  pair_first_second           bigint,
  pair_first_third            bigint,
  pair_second_third           bigint,
  triple_all                  bigint,
  triple_two_of_three         bigint,
  triple_two_of_three_enabled boolean,
  prize                       bigint,
  PRIMARY KEY (ticket_id, line_index),
  CONSTRAINT ticket_line_index_non_negative CHECK (line_index >= 0),
  CONSTRAINT ticket_line_numbers CHECK (bet_numbers_valid(bet_type, numbers)),
  CONSTRAINT ticket_line_stake_whole_pesos CHECK (stake >= 100 AND stake % 100 = 0),
  CONSTRAINT ticket_line_prize_non_negative CHECK (prize >= 0),
  CONSTRAINT ticket_line_snapshot CHECK (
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
    END
  )
);

-- Invariant 2 and seller rules, enforced at insert: the ticket's draw is OPEN and sold_at is inside
-- [open_at, cutoff_at); the seller is an active seller of the ticket's branch.
CREATE FUNCTION ticket_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  d draw%ROWTYPE;
  u app_user%ROWTYPE;
BEGIN
  SELECT * INTO d FROM draw WHERE id = NEW.draw_id;
  IF d.status <> 'OPEN' OR NEW.sold_at < d.open_at OR NEW.sold_at >= d.cutoff_at THEN
    RAISE EXCEPTION 'ticket sold outside the draw''s sale window'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_sold_in_window';
  END IF;

  SELECT * INTO u FROM app_user WHERE id = NEW.seller_id;
  IF u.role <> 'SELLER' OR NOT u.active OR u.branch_id IS DISTINCT FROM NEW.branch_id THEN
    RAISE EXCEPTION 'ticket seller must be an active seller of the ticket''s branch'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_seller_branch';
  END IF;

  IF NEW.prize IS NOT NULL OR NEW.paid_at IS NOT NULL THEN
    RAISE EXCEPTION 'a new ticket has no prize and is not paid'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_new_unpaid';
  END IF;
  RETURN NEW;
END
$$;

-- A ticket's sale data never changes. Its prize may change only while unpaid; once paid, nothing changes.
CREATE FUNCTION ticket_update_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.code, NEW.draw_id, NEW.seller_id, NEW.branch_id, NEW.idempotency_key, NEW.total_stake, NEW.sold_at)
     IS DISTINCT FROM (OLD.id, OLD.code, OLD.draw_id, OLD.seller_id, OLD.branch_id, OLD.idempotency_key, OLD.total_stake, OLD.sold_at) THEN
    RAISE EXCEPTION 'ticket sale data is immutable'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_sale_immutable';
  END IF;
  IF OLD.paid_at IS NOT NULL AND (NEW.prize, NEW.paid_at, NEW.paid_by) IS DISTINCT FROM (OLD.prize, OLD.paid_at, OLD.paid_by) THEN
    RAISE EXCEPTION 'a paid ticket cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_paid_immutable';
  END IF;
  RETURN NEW;
END
$$;

-- A line never changes except its prize, and not even that once the ticket is paid.
CREATE FUNCTION ticket_line_update_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.ticket_id, NEW.line_index, NEW.bet_type, NEW.numbers, NEW.limit_key_id, NEW.stake,
      NEW.single_first, NEW.single_second, NEW.single_third,
      NEW.pair_first_second, NEW.pair_first_third, NEW.pair_second_third,
      NEW.triple_all, NEW.triple_two_of_three, NEW.triple_two_of_three_enabled)
     IS DISTINCT FROM
     (OLD.ticket_id, OLD.line_index, OLD.bet_type, OLD.numbers, OLD.limit_key_id, OLD.stake,
      OLD.single_first, OLD.single_second, OLD.single_third,
      OLD.pair_first_second, OLD.pair_first_third, OLD.pair_second_third,
      OLD.triple_all, OLD.triple_two_of_three, OLD.triple_two_of_three_enabled) THEN
    RAISE EXCEPTION 'ticket line sale data and payout snapshot are immutable'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_line_immutable';
  END IF;
  IF NEW.prize IS DISTINCT FROM OLD.prize AND EXISTS (SELECT 1 FROM ticket WHERE id = NEW.ticket_id AND paid_at IS NOT NULL) THEN
    RAISE EXCEPTION 'a paid ticket cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ticket_paid_immutable';
  END IF;
  RETURN NEW;
END
$$;

-- Tickets and lines are never deleted (ticket cancellation is out of scope).
CREATE FUNCTION forbid_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows cannot be deleted', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_no_delete';
END
$$;

CREATE TRIGGER draw_guard BEFORE UPDATE ON draw FOR EACH ROW EXECUTE FUNCTION draw_guard();
CREATE TRIGGER ticket_insert_guard BEFORE INSERT ON ticket FOR EACH ROW EXECUTE FUNCTION ticket_insert_guard();
CREATE TRIGGER ticket_update_guard BEFORE UPDATE ON ticket FOR EACH ROW EXECUTE FUNCTION ticket_update_guard();
CREATE TRIGGER ticket_no_delete BEFORE DELETE ON ticket FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER ticket_line_update_guard BEFORE UPDATE ON ticket_line FOR EACH ROW EXECUTE FUNCTION ticket_line_update_guard();
CREATE TRIGGER ticket_line_no_delete BEFORE DELETE ON ticket_line FOR EACH ROW EXECUTE FUNCTION forbid_delete();
