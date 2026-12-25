import { type Background, type Chunk, type ChunkId, type CourseMeta, type Lesson, type LessonRef, type LessonSlug, type LessonVerification, type VerificationCounts, lessonRowId } from '~/domain';
import { type CountColumns, type Passage, all, countsOf, first, lessonContent, lessonContentQueries, toLesson } from './lesson-rows';

export interface ReaderLesson {
  course: { id: string; slug: string; title: string; summary: string; version: number; counts: VerificationCounts; seed: boolean };
  outline: { slug: LessonSlug; title: string }[];
  lesson: Lesson;
  verification: LessonVerification;
  passages: ReadonlyMap<ChunkId, Passage>;
  macros: Record<string, string>;
}

/** Seed courses have no doc_ids_json, so their docs come from course_source. */
const DOC_IDS = `COALESCE(v.doc_ids_json, (SELECT json_group_array(doc_id) FROM (SELECT doc_id FROM course_source WHERE course_id = c.id ORDER BY position)))`;

interface PublishedRow extends CountColumns {
  id: string;
  title: string;
  summary: string;
  tags_json: string;
  target_background: string;
  prerequisites_note: string | null;
  source_kind: string;
  version: number;
  doc_ids_json: string;
}

async function publishedRow(db: D1Database, slug: string): Promise<PublishedRow | null> {
  return db
    .prepare(
      `SELECT c.id, c.title, c.summary, c.tags_json, c.target_background, c.prerequisites_note, c.source_kind,
              v.version, ${DOC_IDS} AS doc_ids_json,
              v.n_supported, v.n_unsupported, v.n_contradicted, v.n_unverified_equations, v.n_quiz_disagreements
         FROM course c JOIN course_version v ON v.course_id = c.id AND v.version = c.current_version AND v.published_at IS NOT NULL
        WHERE c.id = ?1 AND c.status = 'published'`,
    )
    .bind(slug)
    .first<PublishedRow>();
}

export async function publishedLesson(db: D1Database, slug: string, lesson: string): Promise<ReaderLesson | null> {
  const c = await publishedRow(db, slug);
  if (!c) return null;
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
  if (!read || !report) return null;
  return {
    course: { id: c.id, slug: c.id, title: c.title, summary: c.summary, version: c.version, counts: countsOf(c), seed: c.source_kind === 'seed' },
    outline: all<{ slug: LessonSlug; title: string }>(results[4]!),
    lesson: toLesson(read.row, read.quiz),
    verification: JSON.parse(report.report),
    passages: read.passages,
    macros: read.macros,
  };
}

export interface PublishedCourse {
  slug: string;
  title: string;
  summary: string;
  tags: string[];
  targetBackground: CourseMeta['targetBackground'];
  prerequisitesNote: string | null;
  version: number;
  seed: boolean;
  counts: VerificationCounts;
  sources: { title: string; url: string | null; license: string }[];
  lessons: { slug: LessonSlug; title: string; prerequisites: LessonSlug[]; counts: VerificationCounts }[];
}

interface LessonSummaryRow extends CountColumns {
  slug: LessonSlug;
  title: string;
  prerequisites_json: string;
}

const lessonClaims = (label: string) =>
  `(SELECT count(*) FROM json_each(rep.body, '$.claims') k WHERE json_extract(k.value, '$.label') = '${label}')`;

/** Per-lesson counts mirror `summarize`, computed in SQL so the report JSON is not parsed in the Worker. */
function courseQueries(db: D1Database, c: PublishedRow): D1PreparedStatement[] {
  return [
    db
      .prepare(`SELECT d.title, d.url, d.license FROM source_doc d JOIN json_each(?1) j ON j.value = d.id ORDER BY j.key`)
      .bind(c.doc_ids_json),
    db
      .prepare(
        `WITH rep AS (
           SELECT json_extract(r.value, '$.lesson') AS lesson, r.value AS body
             FROM course_version v, json_each(v.report_json, '$.lessons') r
            WHERE v.course_id = ?1 AND v.version = ?2)
         SELECT l.slug, l.title, l.prerequisites_json,
                ${lessonClaims('supported')} AS n_supported,
                ${lessonClaims('unsupported')} AS n_unsupported,
                ${lessonClaims('contradicted')} AS n_contradicted,
                (SELECT count(*) FROM json_each(rep.body, '$.equations') e WHERE json_extract(e.value, '$.status') <> 'verbatim') AS n_unverified_equations,
                (SELECT count(*) FROM json_each(rep.body, '$.quizzes') z WHERE json_extract(z.value, '$.agrees') = 0) AS n_quiz_disagreements
           FROM lesson l LEFT JOIN rep ON rep.lesson = l.slug
          WHERE l.course_id = ?1 AND l.version = ?2
          ORDER BY l.position`,
      )
      .bind(c.id, c.version),
  ];
}

function toPublishedCourse(c: PublishedRow, [sources, lessons]: readonly D1Result[]): PublishedCourse {
  return {
    slug: c.id,
    title: c.title,
    summary: c.summary,
    tags: JSON.parse(c.tags_json),
    targetBackground: c.target_background as CourseMeta['targetBackground'],
    prerequisitesNote: c.prerequisites_note,
    version: c.version,
    seed: c.source_kind === 'seed',
    counts: countsOf(c),
    sources: all<{ title: string; url: string | null; license: string }>(sources!),
    lessons: all<LessonSummaryRow>(lessons!).map((l) => ({
      slug: l.slug,
      title: l.title,
      prerequisites: JSON.parse(l.prerequisites_json),
      counts: countsOf(l),
    })),
  };
}

export async function publishedCourse(db: D1Database, slug: string): Promise<PublishedCourse | null> {
  const c = await publishedRow(db, slug);
  return c && toPublishedCourse(c, await db.batch(courseQueries(db, c)));
}

export interface ExplainContext {
  lesson: Pick<Lesson, 'title' | 'blocks' | 'quiz'>;
  chunks: Chunk[];
  targetBackground: Background;
}

/** A published lesson row of any version, so stale pages still work. Null for a draft row or an unknown one. */
export async function explainContext(db: D1Database, lesson: LessonRef): Promise<ExplainContext | null> {
  const course = await db
    .prepare(
      `SELECT c.target_background, ${DOC_IDS} AS doc_ids_json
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
