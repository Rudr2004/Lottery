-- 0003_sessions.sql: login sessions (POC-level auth). The cookie holds a random token; only its
-- SHA-256 hash is stored, so reading this table does not reveal usable session tokens.

CREATE TABLE session (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES app_user (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CONSTRAINT session_token_hash_format CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT session_expiry_after_creation CHECK (expires_at > created_at)
);

CREATE INDEX session_user_idx ON session (user_id);
