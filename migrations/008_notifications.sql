CREATE TABLE notifications (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'reply',
  topic_id BIGINT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  reply_id BIGINT REFERENCES replies(id) ON DELETE CASCADE,
  actor_name TEXT NOT NULL,
  actor_user_id BIGINT,
  excerpt TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX notifications_user_idx ON notifications (user_id, is_read, created_at DESC);
