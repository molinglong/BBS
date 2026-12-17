CREATE TABLE attachments (
  id BIGSERIAL PRIMARY KEY,
  owner_type TEXT CHECK (owner_type IN ('topic', 'reply')),
  owner_id BIGINT,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'image',
  storage_key TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  is_deleted BOOLEAN NOT NULL DEFAULT false,
  CHECK ((owner_type IS NULL) = (owner_id IS NULL))
);

CREATE INDEX attachments_owner_idx
  ON attachments (owner_type, owner_id)
  WHERE owner_id IS NOT NULL AND NOT is_deleted;

CREATE INDEX attachments_unbound_idx
  ON attachments (created_at)
  WHERE owner_id IS NULL;

CREATE INDEX attachments_user_idx ON attachments (user_id);
