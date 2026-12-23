-- 0001_init.sql: the full data model from spec #1, in one D1 database.
-- Conventions:
--   * Times are INTEGER unix milliseconds.
--   * *_json columns hold JSON whose shape is owned by a Zod schema in src/domain.
--     The store parses on read; SQL never interprets them except where noted.
--   * Content rows (lesson, quiz_item, accepted_claim) belong to a course VERSION.
--   * IDs of content rows are derived (see src/domain/ids.ts), so rewriting a version is an upsert.
--   * FTS tables are maintained by TRIGGERS, not by application code, so no writer
--     (seed, import, compile, MCP) can forget to index.

-- ---------- Accounts ----------

CREATE TABLE user (
  id              TEXT PRIMARY KEY,
  display_name    TEXT NOT NULL,
  google_sub      TEXT NOT NULL UNIQUE,
  email           TEXT NOT NULL,
  background      TEXT CHECK (background IN ('cs','physics','finance','biology','high-school')),
  created_at      INTEGER NOT NULL
);

-- Spec: "sessions in D1". Created now so #3 adds no table.
CREATE TABLE session (
  id_hash         TEXT PRIMARY KEY,            -- SHA-256 of the cookie secret
  user_id         TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL
);
CREATE INDEX session_user ON session(user_id);

CREATE TABLE mcp_token (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  token_hash      TEXT NOT NULL UNIQUE,
  label           TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  last_used_at    INTEGER,
  revoked_at      INTEGER
);
CREATE INDEX mcp_token_user ON mcp_token(user_id);

-- ---------- Courses ----------

CREATE TABLE course (
  id                  TEXT PRIMARY KEY,
  slug                TEXT NOT NULL UNIQUE,
  owner_user_id       TEXT REFERENCES user(id) ON DELETE SET NULL,  -- NULL for seed courses
  title               TEXT NOT NULL,
  summary             TEXT NOT NULL,
  tags_json           TEXT NOT NULL DEFAULT '[]',
  target_background   TEXT NOT NULL,
  prerequisites_note  TEXT,
  status              TEXT NOT NULL CHECK (status IN ('draft','published','hidden')),
  current_version     INTEGER,                 -- latest published version; NULL until first publish
  source_kind         TEXT NOT NULL CHECK (source_kind IN ('pdf','import','mcp','seed')),
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL,
  CHECK (status <> 'published' OR current_version IS NOT NULL)
);

-- A version is a draft while published_at IS NULL. At most one draft per course.
-- Counts are GENERATED from report_json (written by store with domain.withCounts),
-- so the catalog reads plain columns and nobody keeps a second copy in sync.
CREATE TABLE course_version (
  course_id               TEXT NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  version                 INTEGER NOT NULL,
  published_at            INTEGER,
  report_json             TEXT,                -- CourseVerification; NULL before the first slop check
  n_supported             INTEGER GENERATED ALWAYS AS (json_extract(report_json, '$.counts.supported')) STORED,
  n_unsupported           INTEGER GENERATED ALWAYS AS (json_extract(report_json, '$.counts.unsupported')) STORED,
  n_contradicted          INTEGER GENERATED ALWAYS AS (json_extract(report_json, '$.counts.contradicted')) STORED,
  n_unverified_equations  INTEGER GENERATED ALWAYS AS (json_extract(report_json, '$.counts.unverifiedEquations')) STORED,
  n_quiz_disagreements    INTEGER GENERATED ALWAYS AS (json_extract(report_json, '$.counts.quizDisagreements')) STORED,
  PRIMARY KEY (course_id, version)
);
CREATE UNIQUE INDEX course_version_one_draft ON course_version(course_id) WHERE published_at IS NULL;

-- Source documents are content-addressed and shared across courses: the same paper
-- has the same chunks, so chunk IDs are global. (Deviation from spec: spec puts `course`
-- on source_doc; this keeps that relation in course_source instead.)
CREATE TABLE source_doc (
  id              TEXT PRIMARY KEY,            -- DocHash (first 8 hex of sha256)
  title           TEXT NOT NULL,
  url             TEXT,
  sha256          TEXT NOT NULL UNIQUE,
  page_count      INTEGER NOT NULL,
  license         TEXT NOT NULL,
  macros_json     TEXT NOT NULL DEFAULT '{}',
  ingest          TEXT NOT NULL CHECK (ingest IN ('gemini','plain-text','hand-written')),
  ingest_flags_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE course_source (
  course_id       TEXT NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  doc_id          TEXT NOT NULL REFERENCES source_doc(id),
  position        INTEGER NOT NULL,
  PRIMARY KEY (course_id, doc_id)
);
CREATE INDEX course_source_doc ON course_source(doc_id);

-- rid is explicit because chunk_fts is keyed by it: VACUUM may renumber an implicit rowid
-- on a table without INTEGER PRIMARY KEY, which would detach every FTS row.
CREATE TABLE source_chunk (
  rid             INTEGER PRIMARY KEY,
  id              TEXT NOT NULL UNIQUE,        -- ChunkId docHash8-p{page}-c{ordinal}
  doc_id          TEXT NOT NULL REFERENCES source_doc(id) ON DELETE CASCADE,
  page            INTEGER NOT NULL,
  ordinal         INTEGER NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('text','equation','table','code','caption')),
  md              TEXT NOT NULL,
  flags_json      TEXT NOT NULL DEFAULT '[]',
  UNIQUE (doc_id, page, ordinal)
);

CREATE TABLE lesson (
  id                  TEXT PRIMARY KEY,        -- `${course_id}/v${version}/${slug}`
  course_id           TEXT NOT NULL,
  version             INTEGER NOT NULL,
  slug                TEXT NOT NULL,           -- stable across versions
  position            INTEGER NOT NULL,
  title               TEXT NOT NULL,
  blocks_json         TEXT NOT NULL,           -- Block[]
  youtube_id          TEXT,
  prerequisites_json  TEXT NOT NULL DEFAULT '[]',  -- LessonSlug[]
  allowed_cites_json  TEXT NOT NULL DEFAULT '[]',  -- ChunkId[]
  FOREIGN KEY (course_id, version) REFERENCES course_version(course_id, version) ON DELETE CASCADE,
  UNIQUE (course_id, version, position),
  UNIQUE (course_id, version, slug)
);

CREATE TABLE quiz_item (
  id              TEXT PRIMARY KEY,            -- `${lesson.id}#${QuizItemId}`
  lesson_id       TEXT NOT NULL REFERENCES lesson(id) ON DELETE CASCADE,
  position        INTEGER NOT NULL,
  stem            TEXT NOT NULL,
  options_json    TEXT NOT NULL,               -- QuizOption[4] incl. misconception {note, block}
  correct         TEXT NOT NULL CHECK (correct IN ('A','B','C','D')),
  explanation     TEXT NOT NULL,
  cites_json      TEXT NOT NULL DEFAULT '[]',
  UNIQUE (lesson_id, position)
);

CREATE TABLE accepted_claim (
  course_id       TEXT NOT NULL,
  version         INTEGER NOT NULL,
  claim_id        TEXT NOT NULL,
  reason          TEXT NOT NULL,
  accepted_at     INTEGER NOT NULL,
  PRIMARY KEY (course_id, version, claim_id),
  FOREIGN KEY (course_id, version) REFERENCES course_version(course_id, version) ON DELETE CASCADE
);

CREATE TABLE compile_job (
  id                    TEXT PRIMARY KEY,
  course_id             TEXT NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  workflow_instance_id  TEXT,
  status                TEXT NOT NULL CHECK (status IN ('queued','running','ready','failed')),
  current_step          TEXT,
  error                 TEXT,
  models_json           TEXT NOT NULL DEFAULT '{}',   -- { step: "provider/model" } as resolved at run time
  prompt_versions_json  TEXT NOT NULL DEFAULT '{}',
  usage_json            TEXT NOT NULL DEFAULT '{}',   -- token usage per step
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL
);
CREATE INDEX compile_job_course ON compile_job(course_id);

-- ---------- Learners ----------

CREATE TABLE enrollment (
  user_id         TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  course_id       TEXT NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  pace_json       TEXT NOT NULL,               -- {kind:'per-week',lessons} | {kind:'target',date}
  started_at      INTEGER NOT NULL,
  PRIMARY KEY (user_id, course_id)
);

CREATE TABLE progress (
  user_id         TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  lesson_id       TEXT NOT NULL REFERENCES lesson(id) ON DELETE CASCADE,
  status          TEXT NOT NULL CHECK (status IN ('not_started','in_progress','complete')),
  last_block_id   TEXT,
  completed_at    INTEGER,
  updated_at      INTEGER NOT NULL,
  PRIMARY KEY (user_id, lesson_id)
);

CREATE TABLE quiz_attempt (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  quiz_item_id    TEXT NOT NULL REFERENCES quiz_item(id) ON DELETE CASCADE,
  chosen          TEXT NOT NULL CHECK (chosen IN ('A','B','C','D')),
  correct         INTEGER NOT NULL CHECK (correct IN (0,1)),
  source          TEXT NOT NULL CHECK (source IN ('web','mcp')),
  created_at      INTEGER NOT NULL
);
CREATE INDEX quiz_attempt_user ON quiz_attempt(user_id, created_at);

CREATE TABLE personal_item (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  lesson_id           TEXT NOT NULL REFERENCES lesson(id) ON DELETE CASCADE,
  anchor_block_id     TEXT NOT NULL,
  kind                TEXT NOT NULL CHECK (kind IN ('note','saved_explanation','agent_addition')),
  md                  TEXT NOT NULL,
  source              TEXT NOT NULL CHECK (source IN ('web','mcp')),
  suggested_to_creator INTEGER NOT NULL DEFAULT 0,
  created_at          INTEGER NOT NULL
);
CREATE INDEX personal_item_user_lesson ON personal_item(user_id, lesson_id);

CREATE TABLE flag (
  id              TEXT PRIMARY KEY,
  lesson_id       TEXT NOT NULL REFERENCES lesson(id) ON DELETE CASCADE,
  quiz_item_id    TEXT REFERENCES quiz_item(id) ON DELETE CASCADE,
  block_id        TEXT,
  kind            TEXT NOT NULL CHECK (kind IN ('factual','citation','quiz','render','other')),
  note            TEXT NOT NULL,
  reporter_user_id TEXT REFERENCES user(id) ON DELETE SET NULL,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','rejected')),
  created_at      INTEGER NOT NULL,
  resolved_at     INTEGER
);
CREATE INDEX flag_lesson ON flag(lesson_id, status);

-- ---------- AI cache ----------
-- kind is the model-registry step that produced the response, so DEMO_MODE can serve
-- any seeded output (ocr, lesson, judge, explainer...) and the list of kinds is the step list.
CREATE TABLE ai_cache (
  key             TEXT PRIMARY KEY,            -- sha256(step, keyParts...)
  kind            TEXT NOT NULL CHECK (kind IN ('ocr','outline','lesson','quiz','judge','explainer','fallback')),
  lesson_id       TEXT,                        -- lesson version the entry belongs to, if any
  response_json   TEXT NOT NULL,
  model           TEXT NOT NULL,               -- "provider/model" that produced it
  hits            INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL
);

-- ---------- Full-text search ----------

-- Catalog search: title, tags, source titles. One FTS row per course, rebuilt from
-- the catalog_doc view by triggers. The view is the single definition of "what is searchable".
CREATE VIEW catalog_doc AS
  SELECT
    c.id AS course_id,
    c.title AS title,
    (SELECT group_concat(j.value, ' ') FROM json_each(c.tags_json) j) AS tags,
    (SELECT group_concat(d.title, ' ')
       FROM course_source cs JOIN source_doc d ON d.id = cs.doc_id
      WHERE cs.course_id = c.id) AS sources
  FROM course c;

CREATE VIRTUAL TABLE catalog_fts USING fts5(
  course_id UNINDEXED, title, tags, sources,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER course_ai AFTER INSERT ON course BEGIN
  INSERT INTO catalog_fts SELECT * FROM catalog_doc WHERE course_id = NEW.id;
END;
CREATE TRIGGER course_au AFTER UPDATE OF title, tags_json ON course BEGIN
  DELETE FROM catalog_fts WHERE course_id = NEW.id;
  INSERT INTO catalog_fts SELECT * FROM catalog_doc WHERE course_id = NEW.id;
END;
CREATE TRIGGER course_ad AFTER DELETE ON course BEGIN
  DELETE FROM catalog_fts WHERE course_id = OLD.id;
END;
CREATE TRIGGER course_source_ai AFTER INSERT ON course_source BEGIN
  DELETE FROM catalog_fts WHERE course_id = NEW.course_id;
  INSERT INTO catalog_fts SELECT * FROM catalog_doc WHERE course_id = NEW.course_id;
END;
CREATE TRIGGER course_source_ad AFTER DELETE ON course_source BEGIN
  DELETE FROM catalog_fts WHERE course_id = OLD.course_id;
  INSERT INTO catalog_fts SELECT * FROM catalog_doc WHERE course_id = OLD.course_id;
END;
CREATE TRIGGER source_doc_au AFTER UPDATE OF title ON source_doc BEGIN
  DELETE FROM catalog_fts WHERE course_id IN (SELECT course_id FROM course_source WHERE doc_id = NEW.id);
  INSERT INTO catalog_fts SELECT * FROM catalog_doc
   WHERE course_id IN (SELECT course_id FROM course_source WHERE doc_id = NEW.id);
END;

-- Chunk search (MCP search_chunks, #7): external-content FTS over source_chunk.md.
CREATE VIRTUAL TABLE chunk_fts USING fts5(
  md, content = 'source_chunk', content_rowid = 'rid',
  tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TRIGGER source_chunk_ai AFTER INSERT ON source_chunk BEGIN
  INSERT INTO chunk_fts(rowid, md) VALUES (NEW.rid, NEW.md);
END;
CREATE TRIGGER source_chunk_ad AFTER DELETE ON source_chunk BEGIN
  INSERT INTO chunk_fts(chunk_fts, rowid, md) VALUES ('delete', OLD.rid, OLD.md);
END;
CREATE TRIGGER source_chunk_au AFTER UPDATE OF md ON source_chunk BEGIN
  INSERT INTO chunk_fts(chunk_fts, rowid, md) VALUES ('delete', OLD.rid, OLD.md);
  INSERT INTO chunk_fts(rowid, md) VALUES (NEW.rid, NEW.md);
END;
