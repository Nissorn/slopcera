import { type Background, type Chunk, type ChunkId, type CourseMeta, type Lesson, type LessonRef, type LessonSlug, type LessonVerification, type VerificationCounts, lessonRowId } from '~/domain';
import { type CountColumns, type Passage, all, countsOf, first, lessonContent, lessonContentQueries, toLesson } from './lesson-rows';

export interface ReaderLesson {
  course: { id: string; slug: string; title: string; summary: string; version: number; counts: VerificationCounts };
  outline: { slug: LessonSlug; title: string }[];
  lesson: Lesson;
  verification: LessonVerification;
  passages: ReadonlyMap<ChunkId, Passage>;
  macros: Record<string, string>;
}

export type PublishedLookup<T> = { kind: 'seed' } | { kind: 'missing' } | { kind: 'found'; value: T };

interface PublishedRow extends CountColumns {
  id: string;
  title: string;
  summary: string;
  tags_json: string;
  target_background: string;
  prerequisites_note: string | null;
  source_kind: string;
  status: string;
  version: number | null;
  doc_ids_json: string | null;
}

async function publishedRow(db: D1Database, slug: string): Promise<PublishedLookup<PublishedRow & { version: number; doc_ids_json: string }>> {
  const row = await db
    .prepare(
      `SELECT c.id, c.title, c.summary, c.tags_json, c.target_background, c.prerequisites_note, c.source_kind, c.status,
              v.version, v.doc_ids_json, v.n_supported, v.n_unsupported, v.n_contradicted, v.n_unverified_equations, v.n_quiz_disagreements
         FROM course c LEFT JOIN course_version v ON v.course_id = c.id AND v.version = c.current_version
        WHERE c.id = ?1`,
    )
    .bind(slug)
    .first<PublishedRow>();
  if (!row) return { kind: 'missing' };
  if (row.source_kind === 'seed') return { kind: 'seed' };
  if (row.status !== 'published' || row.version === null || row.doc_ids_json === null) return { kind: 'missing' };
  return { kind: 'found', value: row as PublishedRow & { version: number; doc_ids_json: string } };
}

export async function publishedLesson(db: D1Database, slug: string, lesson: string): Promise<PublishedLookup<ReaderLesson>> {
  const found = await publishedRow(db, slug);
  if (found.kind !== 'found') return found;
  const c = found.value;
  const results = await db.batch([
    ...lessonContentQueries(db, lessonRowId(c.id as never, c.version, lesson as never), c.doc_ids_json),
    db.prepare(`SELECT slug, title FROM lesson WHERE course_id = ?1 AND version = ?2 ORDER BY position`).bind(c.id, c.version),
    db
      .prepare(
        `SELECT r.value AS report FROM course_version v, json_each(v.report_json, '$.lessons') r
          WHERE v.course_id = ?1 AND v.version = ?2 AND json_extract(r.value, '$.lesson') = ?3`,
      )
      .bind(c.id, c.version, lesson),
  ]);
  const read = lessonContent(results);
  const report = first<{ report: string }>(results[5]!);
  if (!read || !report) return { kind: 'missing' };
  return {
    kind: 'found',
    value: {
      course: { id: c.id, slug: c.id, title: c.title, summary: c.summary, version: c.version, counts: countsOf(c) },
      outline: all<{ slug: LessonSlug; title: string }>(results[4]!),
      lesson: toLesson(read.row, read.quiz),
      verification: JSON.parse(report.report),
      passages: read.passages,
      macros: read.macros,
    },
  };
}

export interface PublishedCourse {
  slug: string;
  title: string;
  summary: string;
  tags: string[];
  targetBackground: CourseMeta['targetBackground'];
  prerequisitesNote: string | null;
  counts: VerificationCounts;
  sources: { title: string; url: string | null; license: string }[];
  lessons: { slug: LessonSlug; title: string; prerequisites: LessonSlug[] }[];
}

export async function publishedCourse(db: D1Database, slug: string): Promise<PublishedLookup<PublishedCourse>> {
  const found = await publishedRow(db, slug);
  if (found.kind !== 'found') return found;
  const c = found.value;
  const [sources, lessons] = await db.batch([
    db
      .prepare(`SELECT d.title, d.url, d.license FROM source_doc d JOIN json_each(?1) j ON j.value = d.id ORDER BY j.key`)
      .bind(c.doc_ids_json),
    db.prepare(`SELECT slug, title, prerequisites_json FROM lesson WHERE course_id = ?1 AND version = ?2 ORDER BY position`).bind(c.id, c.version),
  ]);
  return {
    kind: 'found',
    value: {
      slug: c.id,
      title: c.title,
      summary: c.summary,
      tags: JSON.parse(c.tags_json),
      targetBackground: c.target_background as CourseMeta['targetBackground'],
      prerequisitesNote: c.prerequisites_note,
      counts: countsOf(c),
      sources: all<{ title: string; url: string | null; license: string }>(sources!),
      lessons: all<{ slug: LessonSlug; title: string; prerequisites_json: string }>(lessons!).map((l) => ({
        slug: l.slug,
        title: l.title,
        prerequisites: JSON.parse(l.prerequisites_json),
      })),
    },
  };
}

export interface ExplainContext {
  lesson: Pick<Lesson, 'title' | 'blocks' | 'quiz'>;
  /** The same set the page renders as Sources popovers. */
  chunks: Chunk[];
  targetBackground: Background;
}

/** A published lesson row of any version, so stale pages still work. Null for a draft row or an unknown one. */
export async function explainContext(db: D1Database, lesson: LessonRef): Promise<ExplainContext | null> {
  // A seed course has no doc_ids_json on its version; its documents are in course_source.
  const course = await db
    .prepare(
      `SELECT c.target_background,
              COALESCE(v.doc_ids_json, (SELECT json_group_array(doc_id) FROM course_source WHERE course_id = c.id)) AS doc_ids_json
         FROM lesson l
         JOIN course c ON c.id = l.course_id
         JOIN course_version v ON v.course_id = l.course_id AND v.version = l.version AND v.published_at IS NOT NULL
        WHERE l.id = ?1`,
    )
    .bind(lesson)
    .first<{ target_background: Background; doc_ids_json: string }>();
  if (!course) return null;
  const read = lessonContent(await db.batch(lessonContentQueries(db, lesson, course.doc_ids_json)));
  if (!read) return null;
  const { title, blocks, quiz } = toLesson(read.row, read.quiz);
  return { lesson: { title, blocks, quiz }, chunks: [...read.passages.values()].map((p) => p.chunk), targetBackground: course.target_background };
}
