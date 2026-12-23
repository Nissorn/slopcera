CREATE TABLE lesson_check (
  lesson_id     TEXT PRIMARY KEY REFERENCES lesson(id) ON DELETE CASCADE,
  input_sha     TEXT NOT NULL,
  report_json   TEXT NOT NULL,
  judge_json    TEXT,
  checked_at    INTEGER NOT NULL
);

ALTER TABLE accepted_claim ADD COLUMN claim_text TEXT NOT NULL DEFAULT '';

ALTER TABLE course_version ADD COLUMN meta_json TEXT;
ALTER TABLE course_version ADD COLUMN doc_ids_json TEXT;
ALTER TABLE course_version ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
