-- Nothing reads the 0001 compile_job, so replace it instead of migrating rows.
DROP TABLE compile_job;

CREATE TABLE compile_job (
  id             TEXT PRIMARY KEY,               -- also the Workflow instance id
  owner_user_id  TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('course','lesson')),
  course_id      TEXT REFERENCES course(id) ON DELETE SET NULL,  -- null until a course job writes its draft
  lesson_slug    TEXT,                           -- set only for kind = 'lesson'
  input_json     TEXT NOT NULL,                  -- CompileInput (course) or { lesson } (lesson)
  status         TEXT NOT NULL CHECK (status IN ('running','paused','ready','failed')),
  step_json      TEXT NOT NULL,                  -- CompileStep
  error          TEXT,
  calls_json     TEXT NOT NULL DEFAULT '{}',     -- Record<stepName, CallRecord>
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  CHECK ((kind = 'lesson') = (lesson_slug IS NOT NULL))
);
CREATE INDEX compile_job_owner_day ON compile_job (owner_user_id, kind, created_at);
