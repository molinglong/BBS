-- 好友：互关即好友（好友关系由 follows 双向边推导）；friend_requests 仅保存待处理的好友申请
CREATE TABLE friend_requests (
  from_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (from_id, to_id),
  CHECK (from_id <> to_id)
);

CREATE INDEX friend_requests_to_idx ON friend_requests (to_id, created_at DESC);
