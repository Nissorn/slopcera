-- Flags: a sentence or equation target needs a claim id. The quote is the text flagged, read from the
-- lesson at filing time. The note and reopened lesson say how the creator resolved it.
ALTER TABLE flag ADD COLUMN claim_id TEXT;
ALTER TABLE flag ADD COLUMN quote TEXT;
ALTER TABLE flag ADD COLUMN resolution_note TEXT;
ALTER TABLE flag ADD COLUMN reopened_lesson_id TEXT;
-- One open flag per reporter, lesson, kind, and target. Flags kept after the reporter deleted their
-- account (reporter_user_id NULL) are outside it.
CREATE UNIQUE INDEX flag_one_open ON flag
  (reporter_user_id, lesson_id, kind, COALESCE(claim_id, quiz_item_id, block_id, ''))
  WHERE status = 'open' AND reporter_user_id IS NOT NULL;

-- Personal items: saved explanations keep their quote and cites. A suggestion to the creator gets a
-- decision. suggested_to_creator stays the one "is suggested" fact; suggestion_resolution only records the answer.
ALTER TABLE personal_item ADD COLUMN quote TEXT;
ALTER TABLE personal_item ADD COLUMN cites_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE personal_item ADD COLUMN suggested_at INTEGER;
ALTER TABLE personal_item ADD COLUMN suggestion_resolution TEXT CHECK (suggestion_resolution IN ('used','dismissed'));
CREATE INDEX personal_item_suggested ON personal_item(lesson_id) WHERE suggested_to_creator = 1;

-- Explainer meter: one row per explain request that reached the gateway. Rows older than 2 days are
-- pruned on every reservation.
CREATE TABLE explain_call (
  id      INTEGER PRIMARY KEY,
  user_id TEXT    NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  at      INTEGER NOT NULL,  -- epoch ms
  day     INTEGER NOT NULL   -- floor(at / 86400000), UTC day
);
CREATE INDEX explain_call_user_at ON explain_call(user_id, at);
CREATE INDEX explain_call_day ON explain_call(day);
