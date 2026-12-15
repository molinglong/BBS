ALTER TABLE admin_audit ADD COLUMN IF NOT EXISTS detail TEXT;

CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO site_settings (key, value) VALUES ('readonly', 'false') ON CONFLICT (key) DO NOTHING;

ALTER TABLE topics ADD COLUMN IF NOT EXISTS author_ip TEXT;
ALTER TABLE replies ADD COLUMN IF NOT EXISTS author_ip TEXT;

CREATE INDEX IF NOT EXISTS topics_author_ip_idx ON topics (author_ip) WHERE author_ip IS NOT NULL;
CREATE INDEX IF NOT EXISTS replies_author_ip_idx ON replies (author_ip) WHERE author_ip IS NOT NULL;

CREATE TABLE IF NOT EXISTS ip_bans (
  ip TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  ip TEXT
);

CREATE INDEX IF NOT EXISTS admin_sessions_expires_idx ON admin_sessions (expires_at);

CREATE TABLE IF NOT EXISTS pow_challenges (
  challenge TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS pow_challenges_expires_idx ON pow_challenges (expires_at);
