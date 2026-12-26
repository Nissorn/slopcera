-- Who vouches for a stored source's text: 'slopsera' when the server read the PDF or seeded it, else 'creator'.
-- A creator doc whose supplier deleted their account keeps 'creator' with no supplier, so no one can build on it.
ALTER TABLE source_doc ADD COLUMN provenance TEXT NOT NULL DEFAULT 'creator' CHECK (provenance IN ('slopsera','creator'));
ALTER TABLE source_doc ADD COLUMN supplied_by TEXT REFERENCES user(id) ON DELETE SET NULL;
CREATE INDEX source_doc_supplied_by ON source_doc(supplied_by);

-- Rows written before this column cannot be classified, except the seeded courses' docs.
UPDATE source_doc SET provenance = 'slopsera'
 WHERE id IN (SELECT cs.doc_id FROM course_source cs JOIN course c ON c.id = cs.course_id WHERE c.source_kind = 'seed');
