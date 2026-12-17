ALTER TABLE admin_sessions ADD COLUMN IF NOT EXISTS ua_hash TEXT;
ALTER TABLE admin_sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS admin_totp_used (
  step BIGINT PRIMARY KEY,
  used_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_totp_used_used_at_idx ON admin_totp_used (used_at);
