CREATE TABLE follows (
  follower_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followee_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, followee_id),
  CHECK (follower_id <> followee_id)
);

CREATE INDEX follows_followee_idx ON follows (followee_id);

ALTER TABLE users ADD COLUMN follow_list_visibility TEXT NOT NULL DEFAULT 'public';

ALTER TABLE notifications ALTER COLUMN topic_id DROP NOT NULL;
