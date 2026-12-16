ALTER TABLE user_sessions ADD COLUMN id BIGSERIAL;
ALTER TABLE user_sessions ADD COLUMN ip TEXT;
ALTER TABLE user_sessions ADD COLUMN user_agent TEXT;

CREATE UNIQUE INDEX user_sessions_id_idx ON user_sessions (id);
