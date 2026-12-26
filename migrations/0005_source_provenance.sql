-- Who vouches for a stored source's text: 'slopsera' when the server read the PDF or seeded it, else 'creator'.
-- A creator doc whose supplier deleted their account keeps 'creator' with no supplier, so no one can build on it.
ALTER TABLE source_doc ADD COLUMN provenance TEXT NOT NULL DEFAULT 'creator' CHECK (provenance IN ('slopsera','creator'));
ALTER TABLE source_doc ADD COLUMN supplied_by TEXT REFERENCES user(id) ON DELETE SET NULL;
CREATE INDEX source_doc_supplied_by ON source_doc(supplied_by);

-- Rows written before this column cannot be told apart by who read them, except the seeded courses' docs.
UPDATE source_doc SET provenance = 'slopsera'
 WHERE id IN (SELECT cs.doc_id FROM course_source cs JOIN course c ON c.id = cs.course_id WHERE c.source_kind = 'seed');

-- A creator doc goes to the owner of the earliest course that uses it, so they can still compile from it.
-- Drafts list their docs in doc_ids_json. A course published before that column lists them in course_source only.
UPDATE source_doc SET supplied_by = (
  SELECT c.owner_user_id
    FROM (SELECT v.course_id, j.value AS doc_id FROM course_version v, json_each(v.doc_ids_json) j
          UNION ALL
          SELECT course_id, doc_id FROM course_source) used
    JOIN course c ON c.id = used.course_id
   WHERE used.doc_id = source_doc.id
   ORDER BY c.created_at, c.id
   LIMIT 1)
 WHERE provenance = 'creator';
