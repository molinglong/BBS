-- 私信（1v1 即时聊天）
CREATE TABLE conversations (
  id BIGSERIAL PRIMARY KEY,
  user_low BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_high BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (user_low < user_high),
  UNIQUE (user_low, user_high)
);

CREATE INDEX conversations_low_idx ON conversations (user_low, last_message_at DESC);
CREATE INDEX conversations_high_idx ON conversations (user_high, last_message_at DESC);

CREATE TABLE direct_messages (
  id BIGSERIAL PRIMARY KEY,
  conversation_id BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at TIMESTAMPTZ
);

CREATE INDEX direct_messages_conv_idx ON direct_messages (conversation_id, id DESC);
CREATE INDEX direct_messages_unread_idx ON direct_messages (conversation_id) WHERE read_at IS NULL;

CREATE TABLE user_blocks (
  blocker_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

CREATE INDEX user_blocks_blocked_idx ON user_blocks (blocked_id);

-- 谁可以给我发私信：all=所有登录用户 / following=我关注的人 / none=无人
ALTER TABLE users ADD COLUMN dm_visibility TEXT NOT NULL DEFAULT 'all';
