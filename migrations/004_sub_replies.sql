ALTER TABLE replies
  ADD COLUMN IF NOT EXISTS parent_id BIGINT REFERENCES replies(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS reply_to_author TEXT;

CREATE INDEX IF NOT EXISTS replies_parent_idx
  ON replies (parent_id, created_at, id)
  WHERE parent_id IS NOT NULL;
