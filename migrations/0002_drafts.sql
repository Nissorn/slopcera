-- One stored slop check report per lesson row. A report is fresh while input_sha equals the hash
-- of the lesson's current check input, so no write path has to remember to invalidate it.
CREATE TABLE lesson_check (
  lesson_id     TEXT PRIMARY KEY REFERENCES lesson(id) ON DELETE CASCADE,
  input_sha     TEXT NOT NULL,
  report_json   TEXT NOT NULL,   -- LessonVerification with every `accepted` null
  judge_json    TEXT,            -- {model, promptVersion}, NULL when the check needed no judge call
  checked_at    INTEGER NOT NULL
);

-- Claim ids are positional (`block#s2`), so after an edit the same id can name another sentence.
-- An acceptance applies only while the claim still has the text it was given for.
ALTER TABLE accepted_claim ADD COLUMN claim_text TEXT NOT NULL DEFAULT '';

-- A draft keeps its own metadata and source list until publish copies them onto `course` and
-- `course_source`, so a re-import never changes what the catalog shows before the slop check passes.
ALTER TABLE course_version ADD COLUMN meta_json TEXT;
ALTER TABLE course_version ADD COLUMN doc_ids_json TEXT;
-- Bumped by every draft mutation. Publish writes only at the rev the creator saw.
ALTER TABLE course_version ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
