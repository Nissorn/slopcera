DROP TABLE compile_job;

CREATE TABLE compile_job (
  id             TEXT PRIMARY KEY,
  owner_user_id  TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('course','lesson')),
  course_id      TEXT REFERENCES course(id) ON DELETE SET NULL,
  lesson_slug    TEXT,
  input_json     TEXT NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('running','paused','ready','failed')),
  step_json      TEXT NOT NULL,
  error          TEXT,
  calls_json     TEXT NOT NULL DEFAULT '{}',
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  CHECK ((kind = 'lesson') = (lesson_slug IS NOT NULL))
);
CREATE INDEX compile_job_owner_day ON compile_job (owner_user_id, kind, created_at);
