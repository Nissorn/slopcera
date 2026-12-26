import type { Chunk, ChunkId, Lesson, LessonSlug, Provenance, QuizItem, SourceDoc, VerificationCounts } from '~/domain';

export interface LessonRow {
  id: string;
  slug: string;
  position: number;
  title: string;
  blocks_json: string;
  youtube_id: string | null;
  prerequisites_json: string;
  allowed_cites_json: string;
}

export interface QuizRow {
  id: string;
  lesson_id: string;
  stem: string;
  options_json: string;
  correct: string;
  explanation: string;
  cites_json: string;
}

export interface ChunkRow {
  id: string;
  doc_id: string;
  page: number;
  ordinal: number;
  kind: Chunk['kind'];
  md: string;
  flags_json: string;
  doc_title: string;
  doc_url: string | null;
  doc_ingest: SourceDoc['ingest'];
  doc_provenance: Provenance;
}

export interface Passage {
  chunk: Chunk;
  doc: { id: string; title: string; url: string | null; ingest: SourceDoc['ingest']; provenance: Provenance };
}

export const first = <T>(r: D1Result) => (r.results as T[])[0];
export const all = <T>(r: D1Result) => r.results as T[];

export const quizShortId = (row: QuizRow) => row.id.slice(row.lesson_id.length + 1);

export function toLesson(row: LessonRow, quiz: readonly QuizRow[]): Lesson {
  return {
    slug: row.slug as LessonSlug,
    title: row.title,
    youtubeId: row.youtube_id,
    prerequisites: JSON.parse(row.prerequisites_json),
    allowedCites: JSON.parse(row.allowed_cites_json),
    blocks: JSON.parse(row.blocks_json),
    quiz: quiz.map(
      (q) =>
        ({
          id: quizShortId(q),
          stem: q.stem,
          options: JSON.parse(q.options_json),
          correct: q.correct,
          explanation: q.explanation,
          cites: JSON.parse(q.cites_json),
        }) as QuizItem,
    ),
  } as Lesson;
}

export function toPassage(r: ChunkRow): Passage {
  return {
    chunk: { id: r.id as ChunkId, page: r.page, ordinal: r.ordinal, kind: r.kind, md: r.md, flags: JSON.parse(r.flags_json) },
    doc: { id: r.doc_id, title: r.doc_title, url: r.doc_url, ingest: r.doc_ingest, provenance: r.doc_provenance },
  };
}

export const CHUNK_COLUMNS = `ch.id, ch.doc_id, ch.page, ch.ordinal, ch.kind, ch.md, ch.flags_json, d.title AS doc_title, d.url AS doc_url, d.ingest AS doc_ingest, d.provenance AS doc_provenance`;

const CITED = `(SELECT value FROM lesson l, json_each(l.allowed_cites_json) WHERE l.id = ?1
                UNION SELECT c.value FROM lesson l, json_each(l.blocks_json) b, json_each(b.value, '$.cites') c WHERE l.id = ?1
                UNION SELECT c.value FROM quiz_item q, json_each(q.cites_json) c WHERE q.lesson_id = ?1)`;

export interface LessonContent {
  row: LessonRow;
  quiz: QuizRow[];
  passages: Map<ChunkId, Passage>;
  macros: Record<string, string>;
}

export function lessonContentQueries(db: D1Database, lessonId: string, docIdsJson: string): D1PreparedStatement[] {
  return [
    db.prepare(`SELECT * FROM lesson WHERE id = ?1`).bind(lessonId),
    db.prepare(`SELECT * FROM quiz_item WHERE lesson_id = ?1 ORDER BY position`).bind(lessonId),
    db
      .prepare(
        `SELECT ${CHUNK_COLUMNS}
           FROM source_chunk ch JOIN source_doc d ON d.id = ch.doc_id
          WHERE ch.doc_id IN (SELECT value FROM json_each(?2)) AND ch.id IN ${CITED}
          ORDER BY ch.doc_id, ch.page, ch.ordinal`,
      )
      .bind(lessonId, docIdsJson),
    db.prepare(`SELECT d.macros_json FROM source_doc d JOIN json_each(?1) j ON j.value = d.id ORDER BY j.key`).bind(docIdsJson),
  ];
}

export const CITED_BY_COURSE = `(SELECT j.value FROM lesson l, json_each(l.allowed_cites_json) j WHERE l.course_id = ?1 AND l.version = ?2
                UNION SELECT c.value FROM lesson l, json_each(l.blocks_json) b, json_each(b.value, '$.cites') c WHERE l.course_id = ?1 AND l.version = ?2
                UNION SELECT c.value FROM quiz_item q JOIN lesson l ON l.id = q.lesson_id, json_each(q.cites_json) c WHERE l.course_id = ?1 AND l.version = ?2)`;

export function lessonContent([lesson, quiz, chunks, docs]: readonly D1Result[]): LessonContent | null {
  const row = first<LessonRow>(lesson!);
  if (!row) return null;
  return {
    row,
    quiz: all<QuizRow>(quiz!),
    passages: new Map(all<ChunkRow>(chunks!).map((r) => [r.id as ChunkId, toPassage(r)])),
    macros: Object.assign({}, ...all<{ macros_json: string }>(docs!).map((d) => JSON.parse(d.macros_json))),
  };
}

export interface CountColumns {
  n_supported: number;
  n_unsupported: number;
  n_contradicted: number;
  n_unverified_equations: number;
  n_quiz_disagreements: number;
}

export const countsOf = (r: CountColumns): VerificationCounts => ({
  supported: r.n_supported,
  unsupported: r.n_unsupported,
  contradicted: r.n_contradicted,
  unverifiedEquations: r.n_unverified_equations,
  quizDisagreements: r.n_quiz_disagreements,
});
