ALTER TABLE topics ADD COLUMN IF NOT EXISTS is_pending BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE replies ADD COLUMN IF NOT EXISTS is_pending BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS topics_pending_idx ON topics (created_at DESC) WHERE is_pending;
CREATE INDEX IF NOT EXISTS replies_pending_idx ON replies (created_at DESC) WHERE is_pending;

CREATE TABLE IF NOT EXISTS sensitive_sources (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT false,
  word_count INT NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sensitive_words (
  source_id TEXT NOT NULL REFERENCES sensitive_sources(id) ON DELETE CASCADE,
  word TEXT NOT NULL,
  PRIMARY KEY (source_id, word)
);

CREATE TABLE IF NOT EXISTS sensitive_custom_words (
  word TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS lexicon_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
