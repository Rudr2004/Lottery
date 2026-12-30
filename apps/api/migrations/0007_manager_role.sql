-- 0007_manager_role.sql: a manager in charge of a group of sellers (asked for by the client, 2026-12-30).
--
-- Only the new enum value here: PostgreSQL does not let a transaction use an enum value it added,
-- so everything that refers to 'MANAGER' is in 0008, which runs in its own transaction.

ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'MANAGER';
