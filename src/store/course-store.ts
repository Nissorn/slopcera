import { type Chunk, type DocHash, type DraftCourse, type Provenance, type SourceDoc, type VerifiedCourse, equationClaimId, qualifiedClaimId, withCounts } from '~/domain';
import { type Stmt, stmt } from './statements';

export type CourseWrite =
  | { kind: 'seed'; course: VerifiedCourse; version: number; publishedAt: number }
  | { kind: 'draft'; course: DraftCourse; ownerUserId: string; sourceKind: 'pdf' | 'import' | 'mcp' };

/** Wraps a statement's SQL in the caller's write guard, which supplies the parameters after the ones passed here. */
export type Guard = (sqlFor: (owned: string) => string, ...params: (string | number | null)[]) => Stmt;

/** Who wrote a source doc. Callers pass it from the server, never from a request body. */
export interface SourceOrigin {
  provenance: Provenance;
  suppliedBy: string | null;
}

export type SourceChunk = Chunk & { docId: DocHash };
export const sourceChunks = (sources: readonly SourceDoc[]): SourceChunk[] => sources.flatMap((d) => d.chunks.map((c) => ({ ...c, docId: d.id })));

// D1 caps a string at 2 MB. Three bytes a character is the worst case for UTF-8, so this stays under it.
const CHUNK_GROUP_CHARS = 500_000;

export function groupBySize(chunks: readonly SourceChunk[]): SourceChunk[][] {
  const groups: SourceChunk[][] = [];
  let size = 0;
  for (const chunk of chunks) {
    const cost = chunk.md.length + 200;
    if (groups.length === 0 || size + cost > CHUNK_GROUP_CHARS) {
      groups.push([]);
      size = 0;
    }
    groups.at(-1)!.push(chunk);
    size += cost;
  }
  return groups;
}

// SQLite needs a WHERE after INSERT ... SELECT so ON CONFLICT is not parsed as a join condition.
export function sourceDocStatement(sources: readonly SourceDoc[], origin: SourceOrigin, guarded: Guard, onConflict: 'update' | 'nothing'): Stmt {
  const docs = sources.map(({ chunks: _chunks, ...doc }) => doc);
  return guarded(
    (owned) => `INSERT INTO source_doc (id, title, url, sha256, page_count, license, macros_json, ingest, provenance, supplied_by)
       SELECT json_extract(value, '$.id'), json_extract(value, '$.title'), json_extract(value, '$.url'),
              json_extract(value, '$.sha256'), json_extract(value, '$.pageCount'), json_extract(value, '$.license'),
              json_extract(value, '$.macros'), json_extract(value, '$.ingest'), ?2, ?3
         FROM json_each(?1) WHERE ${owned}
       ON CONFLICT(id) DO ${onConflict === 'update' ? `UPDATE SET title = excluded.title, url = excluded.url, page_count = excluded.page_count,
         license = excluded.license, macros_json = excluded.macros_json, ingest = excluded.ingest,
         provenance = excluded.provenance, supplied_by = excluded.supplied_by` : 'NOTHING'}`,
    JSON.stringify(docs), origin.provenance, origin.suppliedBy,
  );
}

// A chunk is written only into a doc of the same origin, so a write that lost a race adds nothing to another writer's doc.
export function sourceChunkStatement(chunks: readonly SourceChunk[], origin: SourceOrigin, guarded: Guard, onConflict: 'update' | 'nothing'): Stmt {
  return guarded(
    (owned) => `INSERT INTO source_chunk (id, doc_id, page, ordinal, kind, md, flags_json)
       SELECT json_extract(value, '$.id'), json_extract(value, '$.docId'), json_extract(value, '$.page'),
              json_extract(value, '$.ordinal'), json_extract(value, '$.kind'), json_extract(value, '$.md'),
              json_extract(value, '$.flags')
         FROM json_each(?1) WHERE ${owned}
          AND EXISTS (SELECT 1 FROM source_doc d WHERE d.id = json_extract(value, '$.docId') AND d.provenance = ?2 AND d.supplied_by IS ?3)
       ON CONFLICT(id) DO ${onConflict === 'update' ? `UPDATE SET page = excluded.page, ordinal = excluded.ordinal, kind = excluded.kind,
         md = excluded.md, flags_json = excluded.flags_json` : 'NOTHING'}`,
    JSON.stringify(chunks), origin.provenance, origin.suppliedBy,
  );
}

const DRAFT_VERSION = `(SELECT version FROM course_version WHERE course_id = ?1 AND published_at IS NULL)`;

// ON CONFLICT DO UPDATE, not INSERT OR REPLACE: REPLACE does not fire DELETE triggers, which would desync chunk_fts.
export function courseStatements(write: CourseWrite): Stmt[] {
  const { course } = write;
  const seed = write.kind === 'seed';
  const courseId = course.meta.slug;
  const V = seed ? String(write.version) : DRAFT_VERSION;
  const now = seed ? write.publishedAt : Date.now();
  const m = course.meta;

  const lessonKey = `?1 || '/v' || ${V} || '/' || json_extract(value, '$.slug')`;

  const guarded = (sqlFor: (owned: string) => string, ...params: (string | number | null)[]): Stmt =>
    seed
      ? stmt(sqlFor('true'), ...params)
      : stmt(
          sqlFor(`EXISTS (SELECT 1 FROM course WHERE id = ?${params.length + 1} AND owner_user_id = ?${params.length + 2})`),
          ...params, courseId, write.ownerUserId,
        );

  const out: Stmt[] = [];

  out.push(
    seed
      ? stmt(
          `INSERT INTO course (id, slug, owner_user_id, title, summary, tags_json, target_background, prerequisites_note,
                               status, current_version, source_kind, created_at, updated_at)
           VALUES (?1, ?1, NULL, ?2, ?3, ?4, ?5, ?6, 'published', ?7, 'seed', ?8, ?8)
           ON CONFLICT(id) DO UPDATE SET title = excluded.title, summary = excluded.summary, tags_json = excluded.tags_json,
             target_background = excluded.target_background, prerequisites_note = excluded.prerequisites_note,
             status = excluded.status, current_version = excluded.current_version, updated_at = excluded.updated_at`,
          courseId, m.title, m.summary, JSON.stringify(m.tags), m.targetBackground, m.prerequisitesNote, write.version, now,
        )
      : stmt(
          `INSERT INTO course (id, slug, owner_user_id, title, summary, tags_json, target_background, prerequisites_note,
                               status, current_version, source_kind, created_at, updated_at)
           VALUES (?1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, 'draft', NULL, ?8, ?9, ?9)
           ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at WHERE course.owner_user_id = excluded.owner_user_id`,
          courseId, write.ownerUserId, m.title, m.summary, JSON.stringify(m.tags), m.targetBackground,
          m.prerequisitesNote, write.sourceKind, now,
        ),
  );

  out.push(
    seed
      ? stmt(
          `INSERT INTO course_version (course_id, version, published_at, report_json) VALUES (?1, ?2, ?3, ?4)
           ON CONFLICT(course_id, version) DO UPDATE SET published_at = excluded.published_at, report_json = excluded.report_json`,
          courseId, write.version, write.publishedAt, JSON.stringify(withCounts(write.course.verification)),
        )
      : // SQLite needs a WHERE after INSERT ... SELECT so ON CONFLICT is not parsed as a join condition.
        guarded(
          (owned) => `INSERT INTO course_version (course_id, version, published_at, report_json, meta_json, doc_ids_json, rev)
           SELECT ?1, COALESCE(${DRAFT_VERSION}, (SELECT COALESCE(MAX(version), 0) + 1 FROM course_version WHERE course_id = ?1)),
                  NULL, NULL, ?2, ?3, 1
            WHERE ${owned}
           ON CONFLICT(course_id, version) DO UPDATE SET report_json = NULL, meta_json = excluded.meta_json,
             doc_ids_json = excluded.doc_ids_json, rev = course_version.rev + 1`,
          courseId, JSON.stringify(m), JSON.stringify(course.sources.map((d) => d.id)),
        ),
  );

  const onConflict = seed ? 'update' : 'nothing';
  const origin: SourceOrigin = seed ? { provenance: 'slopsera', suppliedBy: null } : { provenance: 'creator', suppliedBy: write.ownerUserId };
  out.push(
    sourceDocStatement(course.sources, origin, guarded, onConflict),
    ...groupBySize(sourceChunks(course.sources)).map((group) => sourceChunkStatement(group, origin, guarded, onConflict)),
  );
  if (seed) {
    out.push(
      stmt(`DELETE FROM course_source WHERE course_id = ?1`, courseId),
      stmt(
        `INSERT INTO course_source (course_id, doc_id, position) SELECT ?1, value, key FROM json_each(?2)`,
        courseId,
        JSON.stringify(course.sources.map((d) => d.id)),
      ),
    );
  }

  // UNIQUE (course_id, version, position) would reject an in-place reorder, so positions go negative first.
  const rows = JSON.stringify(
    course.lessons.map((l, position) => ({
      slug: l.slug, position, title: l.title, blocks: l.blocks, youtubeId: l.youtubeId,
      prerequisites: l.prerequisites, allowedCites: l.allowedCites,
    })),
  );
  out.push(
    guarded(
      (owned) => `DELETE FROM lesson WHERE course_id = ?1 AND version = ${V} AND slug NOT IN (SELECT value FROM json_each(?2)) AND ${owned}`,
      courseId,
      JSON.stringify(course.lessons.map((l) => l.slug)),
    ),
    guarded((owned) => `UPDATE lesson SET position = -position - 1 WHERE course_id = ?1 AND version = ${V} AND ${owned}`, courseId),
    // SQLite needs a WHERE after INSERT ... SELECT so ON CONFLICT is not parsed as a join condition.
    guarded(
      (owned) => `INSERT INTO lesson (id, course_id, version, slug, position, title, blocks_json, youtube_id, prerequisites_json, allowed_cites_json)
       SELECT ${lessonKey}, ?1, ${V}, json_extract(value, '$.slug'), json_extract(value, '$.position'),
              json_extract(value, '$.title'), json_extract(value, '$.blocks'), json_extract(value, '$.youtubeId'),
              json_extract(value, '$.prerequisites'), json_extract(value, '$.allowedCites')
         FROM json_each(?2) WHERE ${owned}
       ON CONFLICT(id) DO UPDATE SET position = excluded.position, title = excluded.title, blocks_json = excluded.blocks_json,
         youtube_id = excluded.youtube_id, prerequisites_json = excluded.prerequisites_json,
         allowed_cites_json = excluded.allowed_cites_json`,
      courseId,
      rows,
    ),
  );

  const quizzes = course.lessons.flatMap((l) =>
    l.quiz.map((q, position) => ({ lesson: l.slug, id: q.id, position, q })),
  );
  const quizRows = JSON.stringify(
    quizzes.map(({ lesson, id, position, q }) => ({
      lesson, id, position, stem: q.stem, options: q.options, correct: q.correct, explanation: q.explanation, cites: q.cites,
    })),
  );
  const lessonIdOf = `?1 || '/v' || ${V} || '/' || json_extract(value, '$.lesson')`;
  const quizKey = `${lessonIdOf} || '#' || json_extract(value, '$.id')`;
  out.push(
    guarded(
      (owned) => `DELETE FROM quiz_item
        WHERE lesson_id IN (SELECT id FROM lesson WHERE course_id = ?1 AND version = ${V})
          AND id NOT IN (SELECT ${quizKey} FROM json_each(?2)) AND ${owned}`,
      courseId,
      quizRows,
    ),
    guarded(
      (owned) => `UPDATE quiz_item SET position = -position - 1
        WHERE lesson_id IN (SELECT id FROM lesson WHERE course_id = ?1 AND version = ${V}) AND ${owned}`,
      courseId,
    ),
    // SQLite needs a WHERE after INSERT ... SELECT so ON CONFLICT is not parsed as a join condition.
    guarded(
      (owned) => `INSERT INTO quiz_item (id, lesson_id, position, stem, options_json, correct, explanation, cites_json)
       SELECT ${quizKey}, ${lessonIdOf}, json_extract(value, '$.position'), json_extract(value, '$.stem'),
              json_extract(value, '$.options'), json_extract(value, '$.correct'), json_extract(value, '$.explanation'),
              json_extract(value, '$.cites')
         FROM json_each(?2) WHERE ${owned}
       ON CONFLICT(id) DO UPDATE SET position = excluded.position, stem = excluded.stem, options_json = excluded.options_json,
         correct = excluded.correct, explanation = excluded.explanation, cites_json = excluded.cites_json`,
      courseId,
      quizRows,
    ),
  );

  if (seed) {
    const latexOf = new Map(
      write.course.lessons.flatMap((l) => l.blocks.flatMap((b) => (b.kind === 'equation' ? [[`${l.slug}/${b.id}`, b.latex] as const] : []))),
    );
    const accepted = write.course.verification.lessons.flatMap((l) => [
      ...l.claims.flatMap((c) =>
        c.accepted ? [{ claimId: qualifiedClaimId(l.lesson, c.claimId), text: c.text, reason: c.accepted.reason }] : [],
      ),
      ...l.equations.flatMap((e) =>
        e.accepted
          ? [{ claimId: qualifiedClaimId(l.lesson, equationClaimId(e.blockId)), text: latexOf.get(`${l.lesson}/${e.blockId}`) ?? '', reason: e.accepted.reason }]
          : [],
      ),
    ]);
    out.push(
      stmt(`DELETE FROM accepted_claim WHERE course_id = ?1 AND version = ?2`, courseId, write.version),
      stmt(
        `INSERT INTO accepted_claim (course_id, version, claim_id, reason, accepted_at, claim_text)
         SELECT ?1, ?2, json_extract(value, '$.claimId'), json_extract(value, '$.reason'), ?3, json_extract(value, '$.text')
           FROM json_each(?4)`,
        courseId, write.version, write.publishedAt, JSON.stringify(accepted),
      ),
    );
  }

  return out;
}
