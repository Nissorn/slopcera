CREATE TABLE judge_call (
  id      INTEGER PRIMARY KEY,
  user_id TEXT    NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  day     INTEGER NOT NULL  -- floor(epoch ms / 86400000), UTC day
);
CREATE INDEX judge_call_user_day ON judge_call(user_id, day);
