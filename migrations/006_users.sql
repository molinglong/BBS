CREATE TABLE users (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_banned BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX user_sessions_user_idx ON user_sessions (user_id);

ALTER TABLE topics ADD COLUMN user_id BIGINT REFERENCES users(id);
ALTER TABLE replies ADD COLUMN user_id BIGINT REFERENCES users(id);

CREATE INDEX topics_user_idx ON topics (user_id);
CREATE INDEX replies_user_idx ON replies (user_id);
