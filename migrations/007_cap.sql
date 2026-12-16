CREATE TABLE IF NOT EXISTS cap_nonces (
  sig TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS cap_nonces_expires_idx ON cap_nonces (expires_at);

CREATE TABLE IF NOT EXISTS cap_tokens (
  token_key TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS cap_tokens_expires_idx ON cap_tokens (expires_at);

DROP TABLE IF EXISTS pow_challenges;
